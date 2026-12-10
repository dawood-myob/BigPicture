import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  LLMError,
  MockProvider,
  assertSafeEndpoint,
  createProvider,
  estimateCostUsd,
  extractJson,
  generateStructured,
  isPrivateHost,
  testConnection,
  validateSettings,
  type FetchLike,
} from './index.js';

interface Call {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

function fakeFetch(responses: Array<{ status?: number; json?: unknown; text?: string } | Error>) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push({ url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (next instanceof Error) return Promise.reject(next);
    if (!next) return Promise.reject(new Error('no response'));
    return Promise.resolve(
      new Response(next.text ?? JSON.stringify(next.json ?? {}), { status: next.status ?? 200 }),
    );
  };
  return { fetchImpl, calls };
}

const header = (call: Call | undefined, name: string) =>
  (call?.init.headers as Record<string, string>)[name];

const openaiReply = (text: string) => ({
  json: {
    model: 'gpt-4o-2024-08-06',
    choices: [{ message: { content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 5 },
  },
});

describe('OpenAI adapter', () => {
  it('sends a chat completion with images and JSON mode and parses usage', async () => {
    const { fetchImpl, calls } = fakeFetch([openaiReply('{"a":1}')]);
    const p = createProvider(
      { provider: 'openai', apiKey: 'sk-secret', model: 'gpt-4o' },
      { fetch: fetchImpl },
    );
    const res = await p.complete({
      system: 'sys',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'what is this?' },
            { type: 'image', mediaType: 'image/png', data: 'QUJD' },
          ],
        },
      ],
      json: true,
      maxTokens: 100,
      temperature: 0.2,
    });
    expect(res).toMatchObject({ text: '{"a":1}', usage: { inputTokens: 12, outputTokens: 5 } });
    const call = calls[0];
    expect(call?.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(header(call, 'authorization')).toBe('Bearer sk-secret');
    expect(call?.init.redirect).toBe('error');
    expect(call?.body).toMatchObject({
      model: 'gpt-4o',
      max_completion_tokens: 100,
      temperature: 0.2,
      response_format: { type: 'json_object' },
    });
    const messages = call?.body.messages as Array<{ role: string; content: unknown }>;
    expect(messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(messages[1]?.content).toEqual([
      { type: 'text', text: 'what is this?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } },
    ]);
  });

  it('maps HTTP failures to error kinds and never leaks the key', async () => {
    const cases: Array<[number, string]> = [
      [401, 'auth'],
      [429, 'rate_limit'],
      [400, 'bad_request'],
      [503, 'server'],
    ];
    for (const [status, kind] of cases) {
      const { fetchImpl } = fakeFetch([
        { status, json: { error: { message: 'bad key sk-secret' } } },
      ]);
      const p = createProvider(
        { provider: 'openai', apiKey: 'sk-secret', model: 'm' },
        { fetch: fetchImpl },
      );
      const err = await p
        .complete({ messages: [{ role: 'user', content: 'x' }] })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(LLMError);
      expect((err as LLMError).kind).toBe(kind);
      expect((err as LLMError).message).not.toContain('sk-secret');
    }
  });

  it('maps network failures', async () => {
    const { fetchImpl } = fakeFetch([new Error('ECONNREFUSED')]);
    const p = createProvider(
      { provider: 'openai', apiKey: 'k-12345', model: 'm' },
      { fetch: fetchImpl },
    );
    await expect(p.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      kind: 'network',
    });
  });

  it('rejects private custom endpoints unless allowed', () => {
    const settings = {
      provider: 'openai' as const,
      apiKey: 'k',
      model: 'm',
      endpoint: 'https://10.0.0.5',
    };
    expect(() => createProvider(settings)).toThrow(/private/i);
    expect(() => createProvider(settings, { allowPrivateEndpoints: true })).not.toThrow();
  });
});

describe('Anthropic adapter', () => {
  it('uses the messages API, headers, image blocks and a JSON instruction', async () => {
    const { fetchImpl, calls } = fakeFetch([
      {
        json: {
          model: 'claude-sonnet-4-20250514',
          content: [{ type: 'text', text: '{"ok":true}' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 20, output_tokens: 7 },
        },
      },
    ]);
    const p = createProvider(
      { provider: 'anthropic', apiKey: 'sk-ant-1', model: 'claude-sonnet-4-20250514' },
      { fetch: fetchImpl },
    );
    const res = await p.complete({
      system: 'sys',
      json: true,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'hi' },
            { type: 'image', mediaType: 'image/jpeg', data: 'QUJD' },
          ],
        },
      ],
    });
    expect(res).toMatchObject({ text: '{"ok":true}', usage: { inputTokens: 20, outputTokens: 7 } });
    const call = calls[0];
    expect(call?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(header(call, 'x-api-key')).toBe('sk-ant-1');
    expect(header(call, 'anthropic-version')).toBe('2023-06-01');
    expect(call?.body.max_tokens).toBe(4096);
    expect(String(call?.body.system)).toContain('JSON');
    expect(call?.body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'hi' },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } },
        ],
      },
    ]);
  });
});

describe('models that refuse a custom temperature', () => {
  const refusal = {
    status: 400,
    json: { error: { message: '`temperature` is deprecated for this model.' } },
  };
  const ok = { json: { content: [{ type: 'text', text: 'hi' }], usage: {} } };

  it('retries once without the temperature and returns the answer', async () => {
    const { fetchImpl, calls } = fakeFetch([refusal, ok]);
    const p = createProvider(
      { provider: 'anthropic', apiKey: 'sk-ant-1', model: 'claude-x' },
      { fetch: fetchImpl },
    );
    const res = await p.complete({ messages: [{ role: 'user', content: 'x' }], temperature: 0.2 });
    expect(res.text).toBe('hi');
    expect(calls).toHaveLength(2);
    expect(calls[0]?.body.temperature).toBe(0.2);
    expect(calls[1]?.body).not.toHaveProperty('temperature');
  });

  it('does the same for OpenAI and Azure OpenAI', async () => {
    for (const settings of [
      { provider: 'openai' as const, apiKey: 'sk-1', model: 'gpt-x' },
      {
        provider: 'copilot' as const,
        apiKey: 'k',
        endpoint: 'https://r.openai.azure.com',
        deployment: 'd',
      },
    ]) {
      const { fetchImpl, calls } = fakeFetch([
        {
          status: 400,
          json: { error: { message: "Unsupported value: 'temperature' does not support 0.2" } },
        },
        openaiReply('fine'),
      ]);
      const res = await createProvider(settings, { fetch: fetchImpl }).complete({
        messages: [{ role: 'user', content: 'x' }],
        temperature: 0.2,
      });
      expect(res.text).toBe('fine');
      expect(calls).toHaveLength(2);
      expect(calls[1]?.body).not.toHaveProperty('temperature');
    }
  });

  it('does not retry other bad requests or requests without a temperature', async () => {
    const other = fakeFetch([
      { status: 400, json: { error: { message: 'max_tokens too large' } } },
    ]);
    const p = createProvider(
      { provider: 'anthropic', apiKey: 'sk-ant-1', model: 'claude-x' },
      { fetch: other.fetchImpl },
    );
    await expect(
      p.complete({ messages: [{ role: 'user', content: 'x' }], temperature: 0.2 }),
    ).rejects.toThrow(/max_tokens/);
    expect(other.calls).toHaveLength(1);

    const plain = fakeFetch([refusal]);
    const q = createProvider(
      { provider: 'anthropic', apiKey: 'sk-ant-1', model: 'claude-x' },
      { fetch: plain.fetchImpl },
    );
    await expect(q.complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow();
    expect(plain.calls).toHaveLength(1);
  });
});

describe('Azure OpenAI ("Copilot") adapter', () => {
  const settings = {
    provider: 'copilot' as const,
    apiKey: 'azure-key-1',
    endpoint: 'https://my-res.openai.azure.com/',
    deployment: 'gpt4o-prod',
    model: 'gpt-4o',
  };

  it('targets the deployment URL with api-key header and no model in the body', async () => {
    const { fetchImpl, calls } = fakeFetch([openaiReply('hello')]);
    const res = await createProvider(settings, { fetch: fetchImpl }).complete({
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(calls[0]?.url).toBe(
      'https://my-res.openai.azure.com/openai/deployments/gpt4o-prod/chat/completions?api-version=2024-10-21',
    );
    expect(header(calls[0], 'api-key')).toBe('azure-key-1');
    expect(calls[0]?.body.model).toBeUndefined();
    expect(res.model).toBe('gpt-4o');
  });

  it('validates the deployment name and endpoint', () => {
    expect(() => createProvider({ ...settings, deployment: '../evil' })).toThrow(/deployment/i);
    expect(() => createProvider({ ...settings, endpoint: 'http://169.254.169.254' })).toThrow();
    expect(() => createProvider({ ...settings, apiVersion: '1&x=y' })).toThrow(/version/i);
  });
});

describe('Ollama adapter', () => {
  it('uses the native chat API and sends images separately', async () => {
    const { fetchImpl, calls } = fakeFetch([
      { json: { model: 'llava', message: { content: 'ok' }, prompt_eval_count: 9, eval_count: 3 } },
    ]);
    const p = createProvider(
      { provider: 'ollama', model: 'llava', endpoint: 'http://localhost:11434' },
      { fetch: fetchImpl, allowPrivateEndpoints: true },
    );
    const res = await p.complete({
      json: true,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'describe' },
            { type: 'image', mediaType: 'image/png', data: 'QUJD' },
          ],
        },
      ],
    });
    expect(res.usage).toEqual({ inputTokens: 9, outputTokens: 3 });
    expect(calls[0]?.url).toBe('http://localhost:11434/api/chat');
    expect(calls[0]?.body).toMatchObject({ stream: false, format: 'json' });
    expect(calls[0]?.body.messages).toEqual([
      { role: 'user', content: 'describe', images: ['QUJD'] },
    ]);
  });

  it('is blocked on localhost unless private endpoints are allowed', () => {
    expect(() => createProvider({ provider: 'ollama', model: 'llama3' })).toThrow(/private|https/i);
  });
});

describe('stubs and validation', () => {
  it('Gemini and Mistral are stubs that report not_implemented', async () => {
    for (const provider of ['gemini', 'mistral'] as const) {
      const p = createProvider({ provider, apiKey: 'k', model: 'm' });
      await expect(p.complete({ messages: [] })).rejects.toMatchObject({ kind: 'not_implemented' });
      expect(validateSettings({ provider, apiKey: 'k', model: 'm' })).toEqual([
        expect.stringContaining('not implemented'),
      ]);
    }
  });

  it('lists missing required fields', () => {
    expect(validateSettings({ provider: 'openai' })).toHaveLength(2);
    expect(validateSettings({ provider: 'copilot', apiKey: 'k' })).toHaveLength(2);
    expect(validateSettings({ provider: 'openai', apiKey: 'k', model: 'gpt-4o' })).toEqual([]);
  });

  it('testConnection reports success and failure without throwing', async () => {
    expect(await testConnection(new MockProvider(['OK']))).toMatchObject({
      ok: true,
      model: 'mock-model',
    });
    const bad = await testConnection(
      new MockProvider([new LLMError('auth', 'Provider returned 401')]),
    );
    expect(bad).toMatchObject({ ok: false, message: 'Provider returned 401' });
  });
});

describe('endpoint safety', () => {
  it('detects private hosts', () => {
    for (const h of [
      'localhost',
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '[::1]',
      'fd00::1',
      'db.internal',
      'intranet',
    ]) {
      expect(isPrivateHost(h), h).toBe(true);
    }
    for (const h of ['api.openai.com', '8.8.8.8', 'my-res.openai.azure.com']) {
      expect(isPrivateHost(h), h).toBe(false);
    }
  });

  it('requires https and rejects credentials', () => {
    expect(() => assertSafeEndpoint('http://example.com', { allowPrivate: false })).toThrow(
      /https/,
    );
    expect(() => assertSafeEndpoint('https://u:p@example.com', { allowPrivate: false })).toThrow(
      /credentials/,
    );
    expect(() => assertSafeEndpoint('ftp://example.com', { allowPrivate: true })).toThrow();
    expect(assertSafeEndpoint('https://example.com', { allowPrivate: false }).hostname).toBe(
      'example.com',
    );
  });
});

describe('structured output', () => {
  const schema = z.object({ name: z.string(), count: z.number().int() });

  it('extracts JSON from fences and prose', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! Here you go: {"a":1} Hope it helps')).toEqual({ a: 1 });
    expect(() => extractJson('no json here')).toThrow();
  });

  it('returns validated data on the first attempt', async () => {
    const p = new MockProvider(['{"name":"x","count":2}']);
    const res = await generateStructured(p, {
      schema,
      request: { messages: [{ role: 'user', content: 'go' }] },
    });
    expect(res).toMatchObject({ data: { name: 'x', count: 2 }, attempts: 1 });
    expect(p.calls[0]?.json).toBe(true);
    expect(p.calls[0]?.system).toContain('JSON Schema');
  });

  it('retries with the validation errors and sums token usage', async () => {
    const p = new MockProvider([
      'not json at all',
      '{"name":"x","count":"two"}',
      '{"name":"x","count":3}',
    ]);
    const res = await generateStructured(p, {
      schema,
      request: { messages: [{ role: 'user', content: 'go' }] },
    });
    expect(res.data).toEqual({ name: 'x', count: 3 });
    expect(res.attempts).toBe(3);
    expect(res.usage.inputTokens).toBe(30);
    const last = p.calls[2]?.messages.at(-1);
    expect(String(last?.content)).toContain('count');
    expect(p.calls[2]?.messages).toHaveLength(5);
  });

  it('fails with invalid_output after the attempt limit and reports spent tokens', async () => {
    const p = new MockProvider(['nope']);
    const err = await generateStructured(p, {
      schema,
      maxAttempts: 2,
      request: { messages: [{ role: 'user', content: 'go' }] },
    }).catch((e: unknown) => e as LLMError);
    expect(err).toBeInstanceOf(LLMError);
    expect(err).toMatchObject({ kind: 'invalid_output', usage: { inputTokens: 20 } });
    expect(p.calls).toHaveLength(2);
  });

  it('propagates provider errors with the usage spent so far', async () => {
    const p = new MockProvider(['{"bad":true}', new LLMError('rate_limit', 'slow down')]);
    const err = await generateStructured(p, {
      schema,
      request: { messages: [{ role: 'user', content: 'go' }] },
    }).catch((e: unknown) => e as LLMError);
    expect(err).toMatchObject({ kind: 'rate_limit', usage: { inputTokens: 10 } });
  });
});

describe('pricing', () => {
  it('estimates cost by longest model prefix and returns null for unknown models', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 };
    expect(estimateCostUsd('gpt-4o-mini-2024-07-18', usage)).toBeCloseTo(0.75);
    expect(estimateCostUsd('gpt-4o-2024-08-06', usage)).toBeCloseTo(12.5);
    expect(estimateCostUsd('claude-sonnet-4-20250514', usage)).toBeCloseTo(18);
    expect(estimateCostUsd('llama3', usage)).toBeNull();
    expect(estimateCostUsd(undefined, usage)).toBeNull();
  });
});
