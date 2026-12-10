import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { z } from 'zod';
import { assertSafeEndpoint, isPrivateHost, LLMError } from '@bigpicture/llm';
import { badRequest } from '../../lib/errors.js';
import type { DeliveryResult, Integration } from './types.js';

const TIMEOUT_MS = 5000;

const configSchema = z.object({ url: z.string().url().max(500) });

const checked = (url: string, allowPrivate: boolean): URL => {
  try {
    return assertSafeEndpoint(url, { allowPrivate });
  } catch (e) {
    throw badRequest(e instanceof LLMError ? e.message : 'The URL is not acceptable');
  }
};

/** Signature scheme: HMAC-SHA256 over `<timestamp>.<body>`, sent as `sha256=<hex>`. */
export const sign = (secret: string, timestamp: string, body: string): string =>
  `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

export const webhook: Integration = {
  kind: 'webhook',
  label: 'Webhook',
  description:
    'Sends a signed JSON POST to a URL you control whenever a selected event happens. ' +
    'Verify X-BigPicture-Signature with your signing secret.',
  configSchema,
  usesSecret: true,

  validate(config, ctx) {
    checked(String(config.url), ctx.config.AI_ALLOW_PRIVATE_ENDPOINTS);
  },

  async deliver({ ctx, config, secret, envelope }): Promise<DeliveryResult> {
    const allowPrivate = ctx.config.AI_ALLOW_PRIVATE_ENDPOINTS;
    let url: URL;
    try {
      url = checked(String(config.url), allowPrivate);
      if (!allowPrivate) {
        // Re-resolve at send time so a name that later points inside the network is refused.
        const addresses = await lookup(url.hostname, { all: true });
        if (addresses.some((a) => isPrivateHost(a.address)))
          return { ok: false, error: 'The host resolves to a private address' };
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Invalid URL' };
    }
    const body = JSON.stringify(envelope);
    const timestamp = String(Math.floor(ctx.now().getTime() / 1000));
    try {
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          'user-agent': 'BigPicture-Webhook/1',
          'x-bigpicture-event': envelope.event,
          'x-bigpicture-delivery': envelope.id,
          'x-bigpicture-timestamp': timestamp,
          ...(secret ? { 'x-bigpicture-signature': sign(secret, timestamp, body) } : {}),
        },
        body,
      });
      await res.body?.cancel();
      const ok = res.status >= 200 && res.status < 300;
      return {
        ok,
        httpStatus: res.status,
        ...(ok ? {} : { error: `The receiver answered ${res.status}` }),
      };
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      return {
        ok: false,
        error: timedOut ? 'Timed out after 5 seconds' : 'Could not reach the receiver',
      };
    }
  },
};
