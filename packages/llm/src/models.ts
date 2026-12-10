import { assertSafeEndpoint, trimSlash } from './endpoint.js';
import { LLMError } from './errors.js';
import { getJson, type FetchLike } from './http.js';
import { ANTHROPIC_VERSION } from './providers/anthropic.js';
import { OLLAMA_DEFAULT_BASE } from './providers/ollama.js';
import { OPENAI_DEFAULT_BASE } from './providers/openai.js';
import type { ProviderId, ProviderSettings } from './types.js';

export interface ModelOption {
  /** The value to send to the provider. */
  id: string;
  /** What to show people. */
  label: string;
}

export interface ModelList {
  models: ModelOption[];
  /** `live` comes from the provider itself; `suggested` is a built-in starting point. */
  source: 'live' | 'suggested';
  /** Why the list is not live, in words a person can act on. */
  message?: string;
}

export interface ListModelsOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  allowPrivateEndpoints?: boolean;
}

const option = (id: string): ModelOption => ({ id, label: id });

/** Shown when the provider cannot be asked. Ids only; no display names are guessed. */
const SUGGESTED: Partial<Record<ProviderId, ModelOption[]>> = {
  openai: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini'].map(option),
  anthropic: [
    'claude-sonnet-4-20250514',
    'claude-opus-4-20250514',
    'claude-3-7-sonnet-20250219',
    'claude-3-5-haiku-20241022',
  ].map(option),
  copilot: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini'].map(option),
  ollama: ['llava', 'llama3.2-vision', 'gemma3'].map(option),
};

const OPENAI_CHAT = /^(gpt-|chatgpt-|o\d)/;
const OPENAI_NOT_CHAT =
  /(embedding|whisper|tts|audio|realtime|transcribe|image|moderation|search|instruct|dall-e)/;

const asRecords = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    : [];

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/**
 * Asks the provider which models the key can use, so people pick from a list instead of typing an
 * id. Never throws: when the live list is unavailable it returns suggestions and says why.
 */
export async function listModels(
  settings: ProviderSettings,
  options: ListModelsOptions = {},
): Promise<ModelList> {
  const suggested = SUGGESTED[settings.provider] ?? [];
  const fallback = (message: string): ModelList => ({
    models: suggested,
    source: 'suggested',
    message,
  });
  const http = {
    fetch: options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init)),
    timeoutMs: options.timeoutMs ?? 15_000,
  };
  const allowPrivate = options.allowPrivateEndpoints ?? false;

  try {
    let models: ModelOption[] = [];
    switch (settings.provider) {
      case 'openai': {
        if (!settings.apiKey) return fallback('Enter an API key to load the live model list.');
        const custom = Boolean(settings.endpoint);
        const base = custom
          ? trimSlash(assertSafeEndpoint(settings.endpoint ?? '', { allowPrivate }).href)
          : OPENAI_DEFAULT_BASE;
        const raw = (await getJson(`${base}/v1/models`, {
          ...http,
          headers: { authorization: `Bearer ${settings.apiKey}` },
          secrets: [settings.apiKey],
        })) as { data?: unknown };
        models = asRecords(raw.data)
          .flatMap((m) => {
            const id = str(m.id);
            return id ? [{ id, created: typeof m.created === 'number' ? m.created : 0 }] : [];
          })
          // A custom endpoint may serve any model name, so only the official API is filtered.
          .filter((m) => custom || (OPENAI_CHAT.test(m.id) && !OPENAI_NOT_CHAT.test(m.id)))
          .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id))
          .map((m) => option(m.id));
        break;
      }
      case 'anthropic': {
        if (!settings.apiKey) return fallback('Enter an API key to load the live model list.');
        const raw = (await getJson('https://api.anthropic.com/v1/models?limit=100', {
          ...http,
          headers: { 'x-api-key': settings.apiKey, 'anthropic-version': ANTHROPIC_VERSION },
          secrets: [settings.apiKey],
        })) as { data?: unknown };
        models = asRecords(raw.data).flatMap((m) => {
          const id = str(m.id);
          return id ? [{ id, label: str(m.display_name) ?? id }] : [];
        });
        break;
      }
      case 'ollama': {
        const base = trimSlash(
          assertSafeEndpoint(settings.endpoint ?? OLLAMA_DEFAULT_BASE, { allowPrivate }).href,
        );
        const raw = (await getJson(`${base}/api/tags`, { ...http, headers: {} })) as {
          models?: unknown;
        };
        models = asRecords(raw.models)
          .flatMap((m) => {
            const id = str(m.name) ?? str(m.model);
            return id ? [option(id)] : [];
          })
          .sort((a, b) => a.id.localeCompare(b.id));
        break;
      }
      case 'copilot':
        return fallback(
          'Azure does not let an API key list deployments. Type the name of your deployment; the model is only used to estimate cost.',
        );
      default:
        return fallback('This provider is not available yet.');
    }
    if (models.length === 0) return fallback('The provider returned no models for this key.');
    return { models, source: 'live' };
  } catch (err) {
    const reason =
      err instanceof LLMError ? err.message : 'Unexpected error contacting the provider';
    return fallback(`Could not load the live list. ${reason}`);
  }
}
