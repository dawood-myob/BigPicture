import { assertSafeEndpoint, trimSlash } from '../endpoint.js';
import { LLMError } from '../errors.js';
import { postJson } from '../http.js';
import { withTemperatureFallback } from '../temperature.js';
import type {
  CompletionRequest,
  CompletionResult,
  LLMProvider,
  ProviderSettings,
} from '../types.js';
import type { AdapterOptions } from './openai.js';
import { openAIChatBody, parseOpenAIChat } from './openai-chat.js';

export const AZURE_DEFAULT_API_VERSION = '2024-10-21';

/** "Microsoft Copilot" in the product UI: a model deployed in the customer's Azure OpenAI resource. */
export class AzureOpenAIProvider implements LLMProvider {
  readonly id = 'copilot' as const;
  readonly label = 'Microsoft Copilot (Azure OpenAI)';
  readonly supportsVision = true;
  private readonly url: string;
  private readonly model: string;

  constructor(
    private readonly settings: ProviderSettings,
    private readonly opts: AdapterOptions,
  ) {
    if (!settings.apiKey) throw new LLMError('config', 'An API key is required');
    if (!settings.endpoint) throw new LLMError('config', 'The Azure OpenAI endpoint is required');
    if (!settings.deployment) throw new LLMError('config', 'The deployment name is required');
    if (!/^[A-Za-z0-9._-]+$/.test(settings.deployment)) {
      throw new LLMError('config', 'The deployment name contains invalid characters');
    }
    const version = settings.apiVersion ?? AZURE_DEFAULT_API_VERSION;
    if (!/^[0-9A-Za-z-]+$/.test(version)) {
      throw new LLMError('config', 'The API version contains invalid characters');
    }
    const base = trimSlash(
      assertSafeEndpoint(settings.endpoint, { allowPrivate: opts.allowPrivateEndpoints }).origin,
    );
    this.model = settings.model ?? settings.deployment;
    this.url = `${base}/openai/deployments/${encodeURIComponent(settings.deployment)}/chat/completions?api-version=${version}`;
  }

  complete(req: CompletionRequest): Promise<CompletionResult> {
    return withTemperatureFallback(req, (r) => this.send(r));
  }

  private async send(req: CompletionRequest): Promise<CompletionResult> {
    const raw = await postJson(this.url, {
      fetch: this.opts.fetch,
      timeoutMs: this.opts.timeoutMs,
      signal: req.signal,
      headers: { 'api-key': this.settings.apiKey ?? '' },
      secrets: [this.settings.apiKey],
      body: openAIChatBody(req),
    });
    const result = parseOpenAIChat(raw, this.model);
    // Azure reports the underlying model; prefer the configured name for cost estimates when given.
    return this.settings.model ? { ...result, model: this.settings.model } : result;
  }
}
