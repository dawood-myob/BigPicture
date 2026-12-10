import { z, type ZodType } from 'zod';
import { LLMError } from './errors.js';
import type {
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  LLMProvider,
  Usage,
} from './types.js';

export interface StructuredOptions<T> {
  schema: ZodType<T>;
  request: CompletionRequest;
  /** Total attempts including the first (default 3). */
  maxAttempts?: number;
  /** Append the JSON Schema to the system prompt (default true). */
  includeSchema?: boolean;
}

export interface StructuredResult<T> {
  data: T;
  usage: Usage;
  model: string;
  attempts: number;
}

/** Pulls a JSON value out of a model reply, tolerating code fences and surrounding prose. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const candidates: string[] = [trimmed];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const start = trimmed.search(/[{[]/);
  if (start >= 0) {
    const open = trimmed[start];
    const end = trimmed.lastIndexOf(open === '{' ? '}' : ']');
    if (end > start) candidates.push(trimmed.slice(start, end + 1));
  }
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      /* try the next candidate */
    }
  }
  throw new SyntaxError('The reply was not valid JSON');
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 10)
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ');
}

function schemaHint(schema: ZodType): string | undefined {
  try {
    return JSON.stringify(z.toJSONSchema(schema, { io: 'input' }));
  } catch {
    return undefined;
  }
}

const add = (a: Usage, b: Usage): Usage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

/**
 * Asks the provider for JSON that matches `schema`. Invalid output is fed back to the model with the
 * validation errors and retried, up to `maxAttempts`. Token usage of every attempt is summed.
 */
export async function generateStructured<T>(
  provider: LLMProvider,
  opts: StructuredOptions<T>,
): Promise<StructuredResult<T>> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  const hint = opts.includeSchema === false ? undefined : schemaHint(opts.schema);
  const system = [
    opts.request.system,
    hint ? `Reply with JSON that conforms to this JSON Schema:\n${hint}` : undefined,
  ]
    .filter(Boolean)
    .join('\n\n');

  const messages: ChatMessage[] = [...opts.request.messages];
  let usage: Usage = { inputTokens: 0, outputTokens: 0 };
  let lastProblem = '';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let result: CompletionResult;
    try {
      result = await provider.complete({
        ...opts.request,
        ...(system ? { system } : {}),
        messages,
        json: true,
      });
    } catch (err) {
      if (err instanceof LLMError) err.usage = usage;
      throw err;
    }
    usage = add(usage, result.usage);

    let problem: string;
    try {
      const parsed = opts.schema.safeParse(extractJson(result.text));
      if (parsed.success) {
        return { data: parsed.data, usage, model: result.model, attempts: attempt };
      }
      problem = describeIssues(parsed.error);
    } catch (err) {
      problem = err instanceof Error ? err.message : 'invalid JSON';
    }
    lastProblem = problem;
    messages.push(
      { role: 'assistant', content: result.text },
      {
        role: 'user',
        content: `That reply was not accepted: ${problem}. Reply again with only the corrected JSON.`,
      },
    );
  }

  const failure = new LLMError(
    'invalid_output',
    `The model did not return valid output after ${maxAttempts} attempts: ${lastProblem}`,
  );
  failure.usage = usage;
  throw failure;
}
