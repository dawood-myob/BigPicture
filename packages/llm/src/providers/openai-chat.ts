import { LLMError } from '../errors.js';
import { num } from '../http.js';
import type { ChatMessage, CompletionRequest, CompletionResult } from '../types.js';

function toOpenAIContent(content: ChatMessage['content']): unknown {
  if (typeof content === 'string') return content;
  return content.map((p) =>
    p.type === 'text'
      ? { type: 'text', text: p.text }
      : { type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.data}` } },
  );
}

/** Request body shared by OpenAI and Azure OpenAI chat completions. */
export function openAIChatBody(req: CompletionRequest): Record<string, unknown> {
  const messages: unknown[] = [];
  if (req.system) messages.push({ role: 'system', content: req.system });
  for (const m of req.messages)
    messages.push({ role: m.role, content: toOpenAIContent(m.content) });
  const body: Record<string, unknown> = { messages };
  if (req.maxTokens !== undefined) body.max_completion_tokens = req.maxTokens;
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.json) body.response_format = { type: 'json_object' };
  return body;
}

export function parseOpenAIChat(raw: unknown, fallbackModel: string): CompletionResult {
  const data = raw as {
    model?: unknown;
    choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>;
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
  };
  const choice = data.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content !== 'string') {
    throw new LLMError('server', 'The provider returned no text (it may have been filtered)');
  }
  return {
    text: content,
    model: typeof data.model === 'string' ? data.model : fallbackModel,
    usage: {
      inputTokens: num(data.usage?.prompt_tokens),
      outputTokens: num(data.usage?.completion_tokens),
    },
    ...(typeof choice?.finish_reason === 'string' ? { finishReason: choice.finish_reason } : {}),
  };
}
