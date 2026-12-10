export interface ShareDto {
  id: string;
  access: 'public' | 'password';
  token: string;
  expiresAt: string | null;
  createdByName: string | null;
  createdAt: string;
  viewCount: number;
  lastViewedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
}

export interface TokenDto {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  ownerName: string;
  mine: boolean;
  status: 'active' | 'expired' | 'revoked';
}

export interface IntegrationKind {
  kind: string;
  label: string;
  description: string;
  usesSecret: boolean;
}

export interface IntegrationDto {
  id: string;
  kind: string;
  name: string;
  config: { url?: string } & Record<string, unknown>;
  hasSecret: boolean;
  events: string[];
  enabled: boolean;
  createdByName: string | null;
  createdAt: string;
}

export interface DeliveryDto {
  id: string;
  event: string;
  ok: boolean;
  httpStatus: number | null;
  error: string | null;
  durationMs: number;
  createdAt: string;
}

export const SCOPE_LABELS: Record<string, string> = {
  'diagrams.read': 'Read diagrams',
  'diagrams.write': 'Create and change diagrams',
  'comments.write': 'Write comments',
};

export const EVENT_LABELS: Record<string, string> = {
  'diagram.created': 'A diagram is created',
  'diagram.status_changed': 'A review status changes',
  'diagram.approved': 'A diagram is approved',
};

export const shareUrl = (origin: string, token: string) => `${origin}/s/${token}`;
export const embedUrl = (origin: string, token: string) => `${origin}/embed/${token}`;

export const embedSnippet = (origin: string, token: string, title: string): string =>
  `<iframe src="${embedUrl(origin, token)}" title="${title.replace(/[<>&"]/g, '')}" width="100%" height="480" style="border:0" loading="lazy"></iframe>`;

export const describeExpiry = (expiresAt: string | null): string =>
  expiresAt ? `expires ${new Date(expiresAt).toLocaleDateString()}` : 'never expires';
