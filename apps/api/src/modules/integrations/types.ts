import type { ZodType } from 'zod';
import type { AppContext } from '../../context.js';

export const EVENTS = ['diagram.created', 'diagram.status_changed', 'diagram.approved'] as const;
export type DiagramEvent = (typeof EVENTS)[number];
export type IntegrationEvent = DiagramEvent | 'ping';

/** What every integration receives. Kept small and free of diagram content on purpose. */
export interface Envelope {
  id: string;
  event: IntegrationEvent;
  createdAt: string;
  actor: string | null;
  diagram?: {
    id: string;
    title: string;
    kind: string;
    status: string;
    version: number;
    url: string | null;
  };
  /** Set for status events. */
  change?: { from: string; to: string; note: string | null };
}

export interface DeliveryResult {
  ok: boolean;
  httpStatus?: number;
  error?: string;
}

/**
 * A destination for diagram events. Adding GitHub, Confluence or Jira later means implementing this
 * interface and registering it; storage, routes, the delivery log and the settings page already exist.
 */
export interface Integration {
  kind: string;
  label: string;
  description: string;
  configSchema: ZodType<Record<string, unknown>>;
  /** Whether the integration signs or authenticates with a secret held encrypted by BigPicture. */
  usesSecret: boolean;
  /** Throws an HttpError when the configuration is unacceptable (e.g. an unsafe URL). */
  validate(config: Record<string, unknown>, ctx: AppContext): void;
  deliver(args: {
    ctx: AppContext;
    config: Record<string, unknown>;
    secret: string | null;
    envelope: Envelope;
  }): Promise<DeliveryResult>;
}
