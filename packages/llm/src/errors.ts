import type { Usage } from './types.js';

export type LLMErrorKind =
  | 'auth'
  | 'rate_limit'
  | 'bad_request'
  | 'server'
  | 'network'
  | 'timeout'
  | 'invalid_output'
  | 'not_implemented'
  | 'config';

export class LLMError extends Error {
  /** Tokens spent before the failure (for example on invalid-output retries). */
  usage?: Usage;
  constructor(
    readonly kind: LLMErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'LLMError';
  }
  get retryable(): boolean {
    return this.kind === 'rate_limit' || this.kind === 'server' || this.kind === 'network';
  }
}

export const isLLMError = (e: unknown): e is LLMError => e instanceof LLMError;
