import { describe, expect, it } from 'vitest';
import { listModels, type FetchLike } from './index.js';

interface Call {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
}

function fakeFetch(reply: { status?: number; json?: unknown } | Error) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers as Record<string, string> });
    if (reply instanceof Error) return Promise.reject(reply);
    return Promise.resolve(
      new Response(JSON.stringify(reply.json ?? {}), { status: reply.status ?? 200 }),
    );
  };
  return { fetchImpl, calls };
}

describe('listModels', () => {
  it('lists chat models from OpenAI, newest first, without embeddings or audio', async () => {
    const { fetchImpl, calls } = fakeFetch({
      json: {
        data: [
          { id: 'text-embedding-3-small', created: 5 },
          { id: 'gpt-4o', created: 10 },
          { id: 'whisper-1', created: 9 },
          { id: 'gpt-4.1', created: 30 },
          { id: 'o3-mini', created: 20 },
          { id: 'gpt-4o-realtime-preview', created: 40 },
          { id: 'dall-e-3', created: 3 },
        ],
      },
    });
    const res = await listModels(
      { provider: 'openai', apiKey: 'sk-secret-123456' },
      { fetch: fetchImpl },
    );
    expect(res.source).toBe('live');
    expect(res.models.map((m) => m.id)).toEqual(['gpt-4.1', 'o3-mini', 'gpt-4o']);
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/models');
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.headers.authorization).toBe('Bearer sk-secret-123456');
  });

  it('does not filter models served by a custom OpenAI-compatible endpoint', async () => {
    const { fetchImpl, calls } = fakeFetch({ json: { data: [{ id: 'mistral-small' }] } });
    const res = await listModels(
      { provider: 'openai', apiKey: 'sk-secret-123456', endpoint: 'https://llm.example.com/' },
      { fetch: fetchImpl },
    );
    expect(res.models.map((m) => m.id)).toEqual(['mistral-small']);
    expect(calls[0]?.url).toBe('https://llm.example.com/v1/models');
  });

  it('uses display names for Anthropic and sends the version header', async () => {
    const { fetchImpl, calls } = fakeFetch({
      json: { data: [{ id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' }] },
    });
    const res = await listModels(
      { provider: 'anthropic', apiKey: 'sk-ant-abcdef' },
      { fetch: fetchImpl },
    );
    expect(res.models).toEqual([{ id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' }]);
    expect(calls[0]?.url).toContain('https://api.anthropic.com/v1/models');
    expect(calls[0]?.headers['x-api-key']).toBe('sk-ant-abcdef');
    expect(calls[0]?.headers['anthropic-version']).toBeTruthy();
  });

  it('lists installed Ollama models, sorted', async () => {
    const { fetchImpl, calls } = fakeFetch({
      json: { models: [{ name: 'llava:13b' }, { name: 'gemma3:4b' }] },
    });
    const res = await listModels(
      { provider: 'ollama', endpoint: 'http://gpu-box:11434' },
      { fetch: fetchImpl, allowPrivateEndpoints: true },
    );
    expect(res.models.map((m) => m.id)).toEqual(['gemma3:4b', 'llava:13b']);
    expect(calls[0]?.url).toBe('http://gpu-box:11434/api/tags');
  });

  it('falls back to suggestions and never leaks the key when the provider refuses', async () => {
    const { fetchImpl } = fakeFetch({
      status: 401,
      json: { error: { message: 'Incorrect API key sk-secret-123456' } },
    });
    const res = await listModels(
      { provider: 'openai', apiKey: 'sk-secret-123456' },
      { fetch: fetchImpl },
    );
    expect(res.source).toBe('suggested');
    expect(res.models.length).toBeGreaterThan(0);
    expect(res.message).toContain('Could not load the live list');
    expect(JSON.stringify(res)).not.toContain('sk-secret-123456');
  });

  it('falls back when the network fails or the endpoint is not allowed', async () => {
    const down = await listModels(
      { provider: 'anthropic', apiKey: 'sk-ant-abcdef' },
      { fetch: fakeFetch(new Error('ECONNREFUSED')).fetchImpl },
    );
    expect(down.source).toBe('suggested');
    const { fetchImpl, calls } = fakeFetch({ json: {} });
    const blocked = await listModels({ provider: 'ollama' }, { fetch: fetchImpl });
    expect(blocked.source).toBe('suggested');
    expect(calls).toHaveLength(0);
  });

  it('asks for a key instead of calling the provider without one', async () => {
    const { fetchImpl, calls } = fakeFetch({ json: {} });
    const res = await listModels({ provider: 'anthropic' }, { fetch: fetchImpl });
    expect(res.source).toBe('suggested');
    expect(res.message).toMatch(/API key/);
    expect(calls).toHaveLength(0);
  });

  it('explains that Azure deployments are typed, and suggests models for cost estimates', async () => {
    const { fetchImpl, calls } = fakeFetch({ json: {} });
    const res = await listModels(
      { provider: 'copilot', apiKey: 'k', endpoint: 'https://r.openai.azure.com' },
      { fetch: fetchImpl },
    );
    expect(res.source).toBe('suggested');
    expect(res.message).toMatch(/deployment/i);
    expect(calls).toHaveLength(0);
  });
});
