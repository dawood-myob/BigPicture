import { describe, expect, it, vi } from 'vitest';
import { ApiError, request } from './api';

const respond = (status: number, body: unknown) =>
  vi.fn(
    async () => new Response(body === undefined ? '' : JSON.stringify(body), { status }),
  ) as unknown as typeof fetch;

describe('request', () => {
  it('sends the CSRF header and JSON body', async () => {
    const f = respond(200, { ok: true });
    await request('POST', '/api/x', { a: 1 }, f);
    const [, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect((init.headers as Record<string, string>)['x-requested-with']).toBe('bigpicture');
    expect(init.body).toBe('{"a":1}');
    expect(init.credentials).toBe('same-origin');
  });

  it('turns error responses into ApiError', async () => {
    const f = respond(409, {
      error: { code: 'conflict', message: 'stale', details: { currentVersion: 3 } },
    });
    await expect(request('PUT', '/api/x', {}, f)).rejects.toMatchObject({
      status: 409,
      code: 'conflict',
      message: 'stale',
    });
  });

  it('maps network failures', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('failed');
    }) as unknown as typeof fetch;
    await expect(request('GET', '/api/x', undefined, f)).rejects.toBeInstanceOf(ApiError);
  });
});
