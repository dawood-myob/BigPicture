import type { CompletionRequest, CompletionResult, LLMProvider, ProviderId } from './types.js';

export type MockReply =
  | string
  | CompletionResult
  | Error
  | ((request: CompletionRequest, call: number) => string | CompletionResult);

/** Scripted provider for tests. Replies are consumed in order; the last one repeats. */
export class MockProvider implements LLMProvider {
  readonly label = 'Mock';
  readonly supportsVision = true;
  readonly calls: CompletionRequest[] = [];

  constructor(
    private readonly script: MockReply[],
    readonly id: ProviderId = 'openai',
    private readonly model = 'mock-model',
  ) {}

  complete(request: CompletionRequest): Promise<CompletionResult> {
    this.calls.push(request);
    const index = Math.min(this.calls.length - 1, this.script.length - 1);
    const reply = this.script[index];
    if (reply === undefined) return Promise.reject(new Error('MockProvider has no replies'));
    if (reply instanceof Error) return Promise.reject(reply);
    const value = typeof reply === 'function' ? reply(request, this.calls.length) : reply;
    if (typeof value !== 'string') return Promise.resolve(value);
    return Promise.resolve({
      text: value,
      model: this.model,
      usage: { inputTokens: 10, outputTokens: Math.ceil(value.length / 4) },
    });
  }
}
