import { LLMError } from './errors.js';
import type { FetchLike } from './http.js';
import { AnthropicProvider } from './providers/anthropic.js';
import { AzureOpenAIProvider } from './providers/azure.js';
import { OllamaProvider } from './providers/ollama.js';
import { OpenAIProvider, type AdapterOptions } from './providers/openai.js';
import { StubProvider } from './providers/stub.js';
import {
  PROVIDER_INFO,
  type CompletionRequest,
  type LLMProvider,
  type ProviderSettings,
} from './types.js';

export interface CreateProviderOptions {
  /** Injectable for tests; defaults to the global fetch. */
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Allow http and private/loopback endpoints (self-hosted models). */
  allowPrivateEndpoints?: boolean;
}

export function createProvider(
  settings: ProviderSettings,
  options: CreateProviderOptions = {},
): LLMProvider {
  const opts: AdapterOptions = {
    fetch: options.fetch ?? ((url, init) => fetch(url, init)),
    timeoutMs: options.timeoutMs ?? 120_000,
    allowPrivateEndpoints: options.allowPrivateEndpoints ?? false,
  };
  switch (settings.provider) {
    case 'openai':
      return new OpenAIProvider(settings, opts);
    case 'anthropic':
      return new AnthropicProvider(settings, opts);
    case 'copilot':
      return new AzureOpenAIProvider(settings, opts);
    case 'ollama':
      return new OllamaProvider(settings, opts);
    case 'gemini':
    case 'mistral':
      return new StubProvider(settings.provider);
  }
}

/** Lists configuration problems without contacting the provider. Empty means valid. */
export function validateSettings(
  settings: ProviderSettings,
  options: { allowPrivateEndpoints?: boolean } = {},
): string[] {
  const info = PROVIDER_INFO[settings.provider];
  if (!info.implemented) return [`${info.label} is not implemented yet`];
  const problems = info.required
    .filter((f) => !settings[f])
    .map((f) => `${f} is required for ${info.label}`);
  if (problems.length) return problems;
  try {
    createProvider(settings, { allowPrivateEndpoints: options.allowPrivateEndpoints ?? false });
  } catch (err) {
    if (err instanceof LLMError) return [err.message];
    throw err;
  }
  return [];
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  model?: string;
  latencyMs: number;
}

const PING: CompletionRequest = {
  system: 'You are a connectivity check.',
  messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
  maxTokens: 20,
};

/** Sends a tiny request to verify the key, endpoint and model. Never throws. */
export async function testConnection(provider: LLMProvider): Promise<ConnectionTestResult> {
  const started = Date.now();
  try {
    const res = await provider.complete(PING);
    return {
      ok: true,
      message: 'Connection successful',
      model: res.model,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    const message =
      err instanceof LLMError ? err.message : 'Unexpected error contacting the provider';
    return { ok: false, message, latencyMs: Date.now() - started };
  }
}
