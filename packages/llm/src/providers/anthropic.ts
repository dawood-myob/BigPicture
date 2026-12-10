import { LLMError } from '../errors.js';
import { num, postJson } from '../http.js';
import { withTemperatureFallback } from '../temperature.js';
import type {
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  LLMProvider,
  ProviderSettings,
} from '../types.js';
import type { AdapterOptions } from './openai.js';

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 4096;
const JSON_INSTRUCTION =
  'Respond with a single valid JSON object and nothing else: no prose and no code fences.';

function toAnthropicContent(content: ChatMessage['content']): unknown {
  if (typeof content === 'string') return content;
  return content.map((p) =>
    p.type === 'text'
      ? { type: 'text', text: p.text }
      : { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.data } },
  );
}

export class AnthropicProvider implements LLMProvider {
  readonly id = 'anthropic' as const;
  readonly label = 'Anthropic (Claude)';
  readonly supportsVision = true;
  private readonly model: string;

  constructor(
    private readonly settings: ProviderSettings,
    private readonly opts: AdapterOptions,
  ) {
    if (!settings.apiKey) throw new LLMError('config', 'An API key is required');
    if (!settings.model) throw new LLMError('config', 'A model is required');
    this.model = settings.model;
  }

  complete(req: CompletionRequest): Promise<CompletionResult> {
    return withTemperatureFallback(req, (r) => this.send(r));
  }

  private async send(req: CompletionRequest): Promise<CompletionResult> {
    const system = [req.system, req.json ? JSON_INSTRUCTION : undefined]
      .filter(Boolean)
      .join('\n\n');
    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: req.messages.map((m) => ({ role: m.role, content: toAnthropicContent(m.content) })),
    };
    if (system) body.system = system;
    if (req.temperature !== undefined) body.temperature = req.temperature;

    const raw = (await postJson(ANTHROPIC_URL, {
      fetch: this.opts.fetch,
      timeoutMs: this.opts.timeoutMs,
      signal: req.signal,
      headers: { 'x-api-key': this.settings.apiKey ?? '', 'anthropic-version': ANTHROPIC_VERSION },
      secrets: [this.settings.apiKey],
      body,
    })) as {
      model?: unknown;
      content?: Array<{ type?: unknown; text?: unknown }>;
      stop_reason?: unknown;
      usage?: { input_tokens?: unknown; output_tokens?: unknown };
    };

    const text = (raw.content ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text as string)
      .join('');
    if (!text) throw new LLMError('server', 'The provider returned no text');
    return {
      text,
      model: typeof raw.model === 'string' ? raw.model : this.model,
      usage: {
        inputTokens: num(raw.usage?.input_tokens),
        outputTokens: num(raw.usage?.output_tokens),
      },
      ...(typeof raw.stop_reason === 'string' ? { finishReason: raw.stop_reason } : {}),
    };
  }
}
