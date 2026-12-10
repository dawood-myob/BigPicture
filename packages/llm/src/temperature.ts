import { isLLMError } from './errors.js';
import type { CompletionRequest } from './types.js';

/** True when a provider refused a request because it does not accept a custom temperature. */
export function rejectsTemperature(err: unknown): boolean {
  return isLLMError(err) && err.kind === 'bad_request' && /temperature/i.test(err.message);
}

/**
 * Newer models (for example recent Claude and reasoning GPT models) only accept their default
 * temperature. Send the request as asked, and if the provider refuses the temperature, retry once without it.
 */
export async function withTemperatureFallback<T>(
  req: CompletionRequest,
  send: (req: CompletionRequest) => Promise<T>,
): Promise<T> {
  if (req.temperature === undefined) return send(req);
  try {
    return await send(req);
  } catch (err) {
    if (!rejectsTemperature(err)) throw err;
    const { temperature: _dropped, ...rest } = req;
    return send(rest);
  }
}
