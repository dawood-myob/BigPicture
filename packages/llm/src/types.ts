export const PROVIDER_IDS = [
  'openai',
  'anthropic',
  'copilot',
  'gemini',
  'mistral',
  'ollama',
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ContentPart =
  | { type: 'text'; text: string }
  /** `data` is the base64-encoded image (no data: prefix). */
  | { type: 'image'; mediaType: string; data: string };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface CompletionRequest {
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /** Ask the model to reply with a single JSON object. */
  json?: boolean;
  signal?: AbortSignal;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface CompletionResult {
  text: string;
  model: string;
  usage: Usage;
  finishReason?: string;
}

/** The single interface every AI feature talks to. */
export interface LLMProvider {
  readonly id: ProviderId;
  readonly label: string;
  readonly supportsVision: boolean;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

/** Per-company provider configuration. The API key is the customer's own. */
export interface ProviderSettings {
  provider: ProviderId;
  apiKey?: string | undefined;
  /** Model id (OpenAI, Anthropic, Ollama). For Azure OpenAI this is only used for cost estimates. */
  model?: string | undefined;
  /** Azure OpenAI resource URL, or an OpenAI-compatible / Ollama base URL. */
  endpoint?: string | undefined;
  /** Azure OpenAI deployment name. */
  deployment?: string | undefined;
  apiVersion?: string | undefined;
}

export type SettingField = 'apiKey' | 'model' | 'endpoint' | 'deployment' | 'apiVersion';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  /** Marketing name used in the UI, e.g. "GPT" or "Claude". */
  description: string;
  implemented: boolean;
  supportsVision: boolean;
  required: SettingField[];
  optional: SettingField[];
}

export const PROVIDER_INFO: Record<ProviderId, ProviderInfo> = {
  openai: {
    id: 'openai',
    label: 'OpenAI (GPT)',
    description: 'GPT models through the OpenAI API.',
    implemented: true,
    supportsVision: true,
    required: ['apiKey', 'model'],
    optional: ['endpoint'],
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    description: 'Claude models through the Anthropic API.',
    implemented: true,
    supportsVision: true,
    required: ['apiKey', 'model'],
    optional: [],
  },
  copilot: {
    id: 'copilot',
    label: 'Microsoft Copilot (Azure OpenAI)',
    description: 'Models deployed in your Azure OpenAI resource.',
    implemented: true,
    supportsVision: true,
    required: ['apiKey', 'endpoint', 'deployment'],
    optional: ['model', 'apiVersion'],
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (local models)',
    description: 'Self-hosted models. The server must be reachable from BigPicture.',
    implemented: true,
    supportsVision: true,
    required: ['model'],
    optional: ['endpoint'],
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    description: 'Not implemented yet.',
    implemented: false,
    supportsVision: true,
    required: ['apiKey', 'model'],
    optional: [],
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral',
    description: 'Not implemented yet.',
    implemented: false,
    supportsVision: false,
    required: ['apiKey', 'model'],
    optional: [],
  },
};
