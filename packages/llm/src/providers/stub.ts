import { LLMError } from '../errors.js';
import type { CompletionResult, LLMProvider, ProviderId } from '../types.js';
import { PROVIDER_INFO } from '../types.js';

/** Placeholder for providers that are planned but not implemented yet. */
export class StubProvider implements LLMProvider {
  readonly label: string;
  readonly supportsVision: boolean;

  constructor(readonly id: ProviderId) {
    this.label = PROVIDER_INFO[id].label;
    this.supportsVision = PROVIDER_INFO[id].supportsVision;
  }

  complete(): Promise<CompletionResult> {
    return Promise.reject(new LLMError('not_implemented', `${this.label} is not implemented yet`));
  }
}
