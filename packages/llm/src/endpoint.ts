import { isIP } from 'node:net';
import { LLMError } from './errors.js';

function isPrivateIPv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  const [a = 0, b = 0] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    a >= 224
  );
}

function isPrivateIPv6(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped?.[1]) return isPrivateIPv4(mapped[1]);
  return /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
}

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const kind = isIP(host);
  if (kind === 4) return isPrivateIPv4(host);
  if (kind === 6) return isPrivateIPv6(host);
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.')
  );
}

/**
 * Validates a user-supplied endpoint to limit server-side request forgery.
 * Private and loopback hosts (and plain http) need `allowPrivate`, which an operator enables
 * for self-hosted models such as Ollama. DNS rebinding is not covered by this check.
 */
export function assertSafeEndpoint(raw: string, opts: { allowPrivate: boolean }): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LLMError('config', 'The endpoint is not a valid URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new LLMError('config', 'The endpoint must use http or https');
  }
  if (url.username || url.password) {
    throw new LLMError('config', 'The endpoint must not contain credentials');
  }
  if (!opts.allowPrivate) {
    if (url.protocol !== 'https:') {
      throw new LLMError('config', 'The endpoint must use https');
    }
    if (isPrivateHost(url.hostname)) {
      throw new LLMError(
        'config',
        'Private and local endpoints are disabled (an operator can set AI_ALLOW_PRIVATE_ENDPOINTS)',
      );
    }
  }
  return url;
}

export const trimSlash = (u: string): string => u.replace(/\/+$/, '');
