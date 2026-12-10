import { LLMError, type LLMErrorKind } from './errors.js';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface PostOptions {
  fetch: FetchLike;
  headers: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal | undefined;
  timeoutMs: number;
  /** Secrets that must never appear in error messages. */
  secrets?: (string | undefined)[];
}

function kindForStatus(status: number): LLMErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server';
  return 'bad_request';
}

function redact(text: string, secrets: (string | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('***');
  return out.length > 300 ? `${out.slice(0, 300)}…` : out;
}

function providerMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const err = (body as { error?: unknown }).error;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string') return msg;
  }
  return undefined;
}

/** Sends a JSON request and returns the parsed JSON body, mapping failures to LLMError. */
async function sendJson(method: 'GET' | 'POST', url: string, opts: PostOptions): Promise<unknown> {
  const secrets = opts.secrets ?? [];
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await opts.fetch(url, {
      method,
      headers:
        method === 'POST' ? { 'content-type': 'application/json', ...opts.headers } : opts.headers,
      ...(method === 'POST' ? { body: JSON.stringify(opts.body) } : {}),
      signal,
      // Never follow redirects: they could carry credentials to another host.
      redirect: 'error',
    });
  } catch (err) {
    if (timeout.aborted) throw new LLMError('timeout', 'The AI provider timed out');
    if (opts.signal?.aborted) throw new LLMError('network', 'The request was cancelled');
    const reason = err instanceof Error ? err.message : 'request failed';
    throw new LLMError('network', redact(`Could not reach the AI provider: ${reason}`, secrets));
  }

  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!res.ok) {
    const detail = providerMessage(parsed) ?? (text.slice(0, 200) || res.statusText);
    throw new LLMError(
      kindForStatus(res.status),
      redact(`Provider returned ${res.status}: ${detail}`, secrets),
      res.status,
    );
  }
  if (parsed === undefined) throw new LLMError('server', 'The provider returned an empty reply');
  return parsed;
}

/** POSTs JSON and returns the parsed JSON body, mapping failures to LLMError. */
export const postJson = (url: string, opts: PostOptions): Promise<unknown> =>
  sendJson('POST', url, opts);

/** GETs JSON (for example a model list), mapping failures to LLMError. */
export const getJson = (url: string, opts: Omit<PostOptions, 'body'>): Promise<unknown> =>
  sendJson('GET', url, opts);

export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
