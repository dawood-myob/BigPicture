import { assertSafeEndpoint, trimSlash } from '../endpoint.js';
import { LLMError } from '../errors.js';
import { postJson, type FetchLike } from '../http.js';
import { withTemperatureFallback } from '../temperature.js';
import type {
  CompletionRequest,
  CompletionResult,
  LLMProvider,
  ProviderSettings,
} from '../types.js';
import { openAIChatBody, parseOpenAIChat } from './openai-chat.js';

export interface AdapterOptions {
  fetch: FetchLike;
  timeoutMs: number;
  allowPrivateEndpoints: boolean;
}

export const OPENAI_DEFAULT_BASE = 'https://api.openai.com';

export class OpenAIProvider implements LLMProvider {
  readonly id = 'openai' as const;
  readonly label = 'OpenAI (GPT)';
  readonly supportsVision = true;
  private readonly url: string;
  private readonly model: string;

  constructor(
    private readonly settings: ProviderSettings,
    private readonly opts: AdapterOptions,
  ) {
    if (!settings.apiKey) throw new LLMError('config', 'An API key is required');
    if (!settings.model) throw new LLMError('config', 'A model is required');
    this.model = settings.model;
    const base = settings.endpoint
      ? trimSlash(
          assertSafeEndpoint(settings.endpoint, { allowPrivate: opts.allowPrivateEndpoints }).href,
        )
      : OPENAI_DEFAULT_BASE;
    this.url = `${base}/v1/chat/completions`;
  }

  complete(req: CompletionRequest): Promise<CompletionResult> {
    return withTemperatureFallback(req, (r) => this.send(r));
  }

  private async send(req: CompletionRequest): Promise<CompletionResult> {
    const raw = await postJson(this.url, {
      fetch: this.opts.fetch,
      timeoutMs: this.opts.timeoutMs,
      signal: req.signal,
      headers: { authorization: `Bearer ${this.settings.apiKey}` },
      secrets: [this.settings.apiKey],
      body: { model: this.model, ...openAIChatBody(req) },
    });
    return parseOpenAIChat(raw, this.model);
  }
}
