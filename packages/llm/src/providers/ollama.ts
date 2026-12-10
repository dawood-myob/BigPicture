import { assertSafeEndpoint, trimSlash } from '../endpoint.js';
import { LLMError } from '../errors.js';
import { num, postJson } from '../http.js';
import type {
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  LLMProvider,
  ProviderSettings,
} from '../types.js';
import type { AdapterOptions } from './openai.js';

export const OLLAMA_DEFAULT_BASE = 'http://localhost:11434';

function toOllamaMessage(m: ChatMessage): Record<string, unknown> {
  if (typeof m.content === 'string') return { role: m.role, content: m.content };
  const text = m.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
  const images = m.content.flatMap((p) => (p.type === 'image' ? [p.data] : []));
  return { role: m.role, content: text, ...(images.length ? { images } : {}) };
}

/** Self-hosted models through Ollama's native chat API (no API key). */
export class OllamaProvider implements LLMProvider {
  readonly id = 'ollama' as const;
  readonly label = 'Ollama (local models)';
  readonly supportsVision = true;
  private readonly url: string;
  private readonly model: string;

  constructor(
    settings: ProviderSettings,
    private readonly opts: AdapterOptions,
  ) {
    if (!settings.model) throw new LLMError('config', 'A model is required');
    this.model = settings.model;
    const base = trimSlash(
      assertSafeEndpoint(settings.endpoint ?? OLLAMA_DEFAULT_BASE, {
        allowPrivate: opts.allowPrivateEndpoints,
      }).href,
    );
    this.url = `${base}/api/chat`;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const messages: Record<string, unknown>[] = [];
    if (req.system) messages.push({ role: 'system', content: req.system });
    for (const m of req.messages) messages.push(toOllamaMessage(m));
    const options: Record<string, unknown> = {};
    if (req.temperature !== undefined) options.temperature = req.temperature;
    if (req.maxTokens !== undefined) options.num_predict = req.maxTokens;

    const raw = (await postJson(this.url, {
      fetch: this.opts.fetch,
      timeoutMs: this.opts.timeoutMs,
      signal: req.signal,
      headers: {},
      body: {
        model: this.model,
        messages,
        stream: false,
        ...(req.json ? { format: 'json' } : {}),
        ...(Object.keys(options).length ? { options } : {}),
      },
    })) as {
      model?: unknown;
      message?: { content?: unknown };
      done_reason?: unknown;
      prompt_eval_count?: unknown;
      eval_count?: unknown;
    };

    const text = raw.message?.content;
    if (typeof text !== 'string') throw new LLMError('server', 'The provider returned no text');
    return {
      text,
      model: typeof raw.model === 'string' ? raw.model : this.model,
      usage: { inputTokens: num(raw.prompt_eval_count), outputTokens: num(raw.eval_count) },
      ...(typeof raw.done_reason === 'string' ? { finishReason: raw.done_reason } : {}),
    };
  }
}
