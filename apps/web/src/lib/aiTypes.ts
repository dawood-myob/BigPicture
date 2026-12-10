export type SettingField = 'apiKey' | 'model' | 'endpoint' | 'deployment' | 'apiVersion';

export interface AiProviderView {
  id: string;
  label: string;
  description: string;
  implemented: boolean;
  supportsVision: boolean;
  required: SettingField[];
  optional: SettingField[];
  configured: boolean;
  isDefault: boolean;
  settings: {
    model: string | null;
    endpoint: string | null;
    deployment: string | null;
    apiVersion: string | null;
    hasKey: boolean;
    keyHint: string | null;
    updatedAt: string;
  } | null;
}

export interface AiTestResult {
  ok: boolean;
  message: string;
  model?: string;
  latencyMs: number;
}

export interface ModelList {
  models: Array<{ id: string; label: string }>;
  source: 'live' | 'suggested';
  message?: string;
}

export interface AiUsage {
  days: number;
  totals: {
    calls: number;
    failedCalls: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    unpricedCalls: number;
  };
  items: Array<{
    provider: string;
    model: string | null;
    purpose: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number | null;
    unpricedCalls: number;
    failedCalls: number;
  }>;
  note: string;
}

export interface AiStatus {
  configured: boolean;
  provider: string | null;
  label: string | null;
  supportsVision: boolean;
}
