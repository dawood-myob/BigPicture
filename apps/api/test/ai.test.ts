/* eslint-disable @typescript-eslint/no-explicit-any -- JSON response bodies in tests are intentionally loosely typed */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FetchLike } from '@bigpicture/llm';
import { decryptSecret, deriveSecretKey, encryptSecret } from '../src/lib/crypto.js';
import { RateLimiter } from '../src/lib/ratelimit.js';
import { getProvider } from '../src/modules/ai/service.js';
import {
  Client,
  addUser,
  createCompanyWithAdmin,
  makeApp,
  platformClient,
  type TestApp,
} from './helpers.js';

const KEY = 'sk-test-secret-key-1234567890';

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: any;
}
const seen: Seen[] = [];
let nextReplies: Array<{ status?: number; json: unknown }> = [];

const fakeFetch: FetchLike = (url, init) => {
  seen.push({
    url,
    headers: init.headers as Record<string, string>,
    body: init.body ? JSON.parse(String(init.body)) : undefined,
  });
  if (init.method === 'GET' && url.endsWith('/v1/models')) {
    return Promise.resolve(
      new Response(JSON.stringify({ data: [{ id: 'gpt-4o', created: 2 }, { id: 'whisper-1' }] })),
    );
  }
  const reply = nextReplies.shift() ?? {
    json: {
      model: 'gpt-4o-2024-08-06',
      choices: [{ message: { content: 'OK' } }],
      usage: { prompt_tokens: 1000, completion_tokens: 500 },
    },
  };
  return Promise.resolve(new Response(JSON.stringify(reply.json), { status: reply.status ?? 200 }));
};

describe('AI provider settings', () => {
  let t: TestApp;
  let admin: Client;
  let editor: Client;
  let companyId: string;
  let other: Client;

  beforeAll(async () => {
    t = await makeApp({}, (ctx) => {
      ctx.llmFetch = fakeFetch;
    });
    const platform = await platformClient(t);
    const a = await createCompanyWithAdmin(t, platform, 'aico');
    admin = a.admin;
    companyId = a.companyId;
    editor = (await addUser(admin, 'aico', 'ai-editor', 'editor')).client;
    other = (await createCompanyWithAdmin(t, platform, 'otherco')).admin;
  });
  afterAll(() => t.close());

  it('starts with nothing configured', async () => {
    const res = await admin.get('/api/ai/providers');
    expect(res.status).toBe(200);
    expect(res.body.providers.map((p: any) => p.id)).toEqual([
      'openai',
      'anthropic',
      'copilot',
      'gemini',
      'mistral',
      'ollama',
    ]);
    expect(res.body.providers.every((p: any) => !p.configured)).toBe(true);
    expect((await editor.get('/api/ai/status')).body).toMatchObject({ configured: false });
  });

  it('is restricted to admins (settings.manage) and needs the CSRF header', async () => {
    expect((await editor.get('/api/ai/providers')).status).toBe(403);
    expect(
      (await editor.put('/api/ai/providers/openai', { apiKey: KEY, model: 'gpt-4o' })).status,
    ).toBe(403);
    expect((await editor.get('/api/ai/usage')).status).toBe(403);
    expect((await new Client(t.app).get('/api/ai/status')).status).toBe(401);
    const noCsrf = new Client(t.app, false);
    noCsrf.cookie = admin.cookie;
    expect(
      (await noCsrf.put('/api/ai/providers/openai', { apiKey: KEY, model: 'gpt-4o' })).status,
    ).toBe(403);
  });

  it('validates input and rejects unimplemented providers', async () => {
    expect((await admin.put('/api/ai/providers/openai', { model: 'gpt-4o' })).status).toBe(400);
    expect(
      (
        await admin.put('/api/ai/providers/copilot', {
          apiKey: KEY,
          endpoint: 'https://x.openai.azure.com',
        })
      ).status,
    ).toBe(400);
    expect((await admin.put('/api/ai/providers/gemini', { apiKey: KEY, model: 'x' })).status).toBe(
      400,
    );
    expect((await admin.put('/api/ai/providers/bogus', {})).status).toBe(400);
    expect(
      (
        await admin.put('/api/ai/providers/openai', {
          apiKey: KEY,
          model: 'm',
          endpoint: 'http://10.0.0.1',
        })
      ).status,
    ).toBe(400);
  });

  it('stores the key encrypted, returns only a hint and makes the first provider default', async () => {
    const res = await admin.put('/api/ai/providers/openai', { apiKey: KEY, model: 'gpt-4o' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(KEY);
    const openai = res.body.providers.find((p: any) => p.id === 'openai');
    expect(openai).toMatchObject({
      configured: true,
      isDefault: true,
      settings: { model: 'gpt-4o', hasKey: true, keyHint: '…7890' },
    });

    const row = await t.ctx.db.one<{ key_enc: string }>(
      'SELECT key_enc FROM ai_providers WHERE company_id = $1 AND provider = $2',
      [companyId, 'openai'],
    );
    expect(row?.key_enc).toBeTruthy();
    expect(row?.key_enc).not.toContain(KEY);
    expect(decryptSecret(t.ctx.secretKey, row?.key_enc ?? '', `${companyId}:openai`)).toBe(KEY);
    // Never appears in the audit log either.
    const audits = await t.ctx.db.query('SELECT details FROM audit_log WHERE action LIKE $1', [
      'ai.%',
    ]);
    expect(JSON.stringify(audits)).not.toContain(KEY);

    expect((await editor.get('/api/ai/status')).body).toMatchObject({
      configured: true,
      provider: 'openai',
    });
  });

  it('keeps the stored key when updating without one', async () => {
    const res = await admin.put('/api/ai/providers/openai', { model: 'gpt-4o-mini' });
    expect(res.status).toBe(200);
    expect(res.body.providers.find((p: any) => p.id === 'openai').settings).toMatchObject({
      model: 'gpt-4o-mini',
      hasKey: true,
      keyHint: '…7890',
    });
  });

  it('tests the connection using the saved key and reports provider failures', async () => {
    seen.length = 0;
    const ok = await admin.post('/api/ai/providers/openai/test', {});
    expect(ok.body).toMatchObject({ ok: true, message: 'Connection successful' });
    expect(seen[0]?.headers.authorization).toBe(`Bearer ${KEY}`);

    nextReplies = [{ status: 401, json: { error: { message: `Incorrect API key ${KEY}` } } }];
    const bad = await admin.post('/api/ai/providers/openai/test', {});
    expect(bad.status).toBe(200);
    expect(bad.body.ok).toBe(false);
    expect(JSON.stringify(bad.body)).not.toContain(KEY);

    // Unsaved edits can be tested before saving.
    seen.length = 0;
    await admin.post('/api/ai/providers/openai/test', {
      apiKey: 'sk-unsaved-key-99999',
      model: 'gpt-4.1',
    });
    expect(seen[0]?.headers.authorization).toBe('Bearer sk-unsaved-key-99999');
    expect(seen[0]?.body.model).toBe('gpt-4.1');
    const stillSaved = await t.ctx.db.one<{ key_hint: string }>(
      'SELECT key_hint FROM ai_providers WHERE company_id = $1 AND provider = $2',
      [companyId, 'openai'],
    );
    expect(stillSaved?.key_hint).toBe('…7890');
  });

  it('lists models using the saved key, or an unsaved one, for admins only', async () => {
    seen.length = 0;
    const saved = await admin.post('/api/ai/providers/openai/models', {});
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      source: 'live',
      models: [{ id: 'gpt-4o', label: 'gpt-4o' }],
    });
    expect(seen[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(saved.body)).not.toContain(KEY);

    seen.length = 0;
    await admin.post('/api/ai/providers/openai/models', { apiKey: 'sk-unsaved-key-99999' });
    expect(seen[0]?.headers.authorization).toBe('Bearer sk-unsaved-key-99999');

    expect((await editor.post('/api/ai/providers/openai/models', {})).status).toBe(403);
    // Another company has no saved key, so it gets suggestions without any call.
    seen.length = 0;
    const none = await other.post('/api/ai/providers/openai/models', {});
    expect(none.body.source).toBe('suggested');
    expect(seen).toHaveLength(0);
  });

  it('reports missing configuration in the test endpoint without calling the provider', async () => {
    seen.length = 0;
    const res = await admin.post('/api/ai/providers/anthropic/test', {});
    expect(res.body).toMatchObject({ ok: false });
    expect(seen).toHaveLength(0);
  });

  it('supports Anthropic and Azure OpenAI (Copilot) and switching the default', async () => {
    expect(
      (
        await admin.put('/api/ai/providers/anthropic', {
          apiKey: 'sk-ant-abcdef12345',
          model: 'claude-sonnet-4-20250514',
        })
      ).status,
    ).toBe(200);
    const az = await admin.put('/api/ai/providers/copilot', {
      apiKey: 'azure-key-abcdef123',
      endpoint: 'https://res.openai.azure.com',
      deployment: 'prod-gpt4o',
      model: 'gpt-4o',
    });
    expect(az.status).toBe(200);

    seen.length = 0;
    await admin.post('/api/ai/providers/copilot/test', {});
    expect(seen[0]?.url).toContain('/openai/deployments/prod-gpt4o/chat/completions');
    expect(seen[0]?.headers['api-key']).toBe('azure-key-abcdef123');

    const def = await admin.put('/api/ai/default', { provider: 'anthropic' });
    expect(def.body.providers.filter((p: any) => p.isDefault).map((p: any) => p.id)).toEqual([
      'anthropic',
    ]);
    expect((await admin.put('/api/ai/default', { provider: 'ollama' })).status).toBe(404);
  });

  it('promotes another provider when the default is removed', async () => {
    const res = await admin.delete('/api/ai/providers/anthropic');
    expect(res.status).toBe(200);
    expect(res.body.providers.filter((p: any) => p.isDefault)).toHaveLength(1);
    expect((await admin.delete('/api/ai/providers/anthropic')).status).toBe(404);
  });

  it('isolates companies', async () => {
    expect((await other.get('/api/ai/status')).body).toMatchObject({ configured: false });
    const list = await other.get('/api/ai/providers');
    expect(list.body.providers.every((p: any) => !p.configured)).toBe(true);
  });

  it('records usage with token counts and an estimated cost', async () => {
    const before = (await admin.get('/api/ai/usage')).body.totals.calls;
    const provider = await getProvider(t.ctx, { id: 'u1', companyId }, 'unit-test', 'openai');
    const res = await provider.complete({ messages: [{ role: 'user', content: 'hi' }] });
    expect(res.usage).toEqual({ inputTokens: 1000, outputTokens: 500 });

    const usage = (await admin.get('/api/ai/usage?days=7')).body;
    expect(usage.totals.calls).toBe(before + 1);
    const item = usage.items.find((i: any) => i.purpose === 'unit-test');
    expect(item).toMatchObject({
      provider: 'openai',
      calls: 1,
      inputTokens: 1000,
      outputTokens: 500,
      failedCalls: 0,
    });
    // gpt-4o: 1000 * $2.5/M + 500 * $10/M = $0.0075
    expect(item.costUsd).toBeCloseTo(0.0075, 6);
    expect((await admin.get('/api/ai/usage?days=0')).status).toBe(400);
  });

  it('records failures and maps them to API errors', async () => {
    nextReplies = [{ status: 429, json: { error: { message: 'slow down' } } }];
    const provider = await getProvider(t.ctx, { id: 'u1', companyId }, 'fail-test', 'openai');
    await expect(
      provider.complete({ messages: [{ role: 'user', content: 'hi' }] }),
    ).rejects.toMatchObject({
      status: 429,
      code: 'ai_rate_limited',
    });
    const usage = (await admin.get('/api/ai/usage')).body;
    expect(usage.items.find((i: any) => i.purpose === 'fail-test')).toMatchObject({
      calls: 1,
      failedCalls: 1,
    });
  });

  it('refuses to run AI features when nothing is configured', async () => {
    await expect(
      getProvider(t.ctx, { id: 'u', companyId: 'no-such-company' }, 'x'),
    ).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe('rate limiting', () => {
  it('limits AI calls per company', async () => {
    const t = await makeApp({ AI_RATE_LIMIT_PER_MIN: '2' }, (ctx) => {
      ctx.llmFetch = fakeFetch;
    });
    try {
      const platform = await platformClient(t);
      const { admin, companyId } = await createCompanyWithAdmin(t, platform, 'ratelimited');
      await admin.put('/api/ai/providers/openai', { apiKey: KEY, model: 'gpt-4o' });
      const provider = await getProvider(t.ctx, { id: 'u', companyId }, 'rl');
      const ask = () => provider.complete({ messages: [{ role: 'user', content: 'hi' }] });
      await ask();
      await ask();
      await expect(ask()).rejects.toMatchObject({ status: 429 });
    } finally {
      await t.close();
    }
  });

  it('RateLimiter window slides', () => {
    let now = 0;
    const rl = new RateLimiter(1, 1000, () => now);
    rl.consume('a');
    expect(() => rl.consume('a')).toThrow();
    rl.consume('b');
    now = 1001;
    expect(() => rl.consume('a')).not.toThrow();
  });
});

describe('secret encryption', () => {
  const key = deriveSecretKey('a-test-secret-of-at-least-32-characters!!');

  it('round-trips and uses a fresh IV each time', () => {
    const a = encryptSecret(key, 'hello', 'c:p');
    const b = encryptSecret(key, 'hello', 'c:p');
    expect(a).not.toBe(b);
    expect(decryptSecret(key, a, 'c:p')).toBe('hello');
  });

  it('fails on tampering, wrong context or wrong key', () => {
    const a = encryptSecret(key, 'hello', 'c:p');
    expect(() => decryptSecret(key, a, 'other:p')).toThrow();
    expect(() =>
      decryptSecret(deriveSecretKey('different-secret-different-secret-12'), a, 'c:p'),
    ).toThrow();
    const parts = a.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decryptSecret(key, parts.join('.'), 'c:p')).toThrow();
    expect(() => decryptSecret(key, 'garbage', 'c:p')).toThrow();
  });
});
