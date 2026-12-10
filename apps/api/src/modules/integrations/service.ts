import { z } from 'zod';
import type { AppContext, AuthUser } from '../../context.js';
import { audit } from '../../lib/audit.js';
import { decryptSecret, encryptSecret } from '../../lib/crypto.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { newId, randomToken } from '../../lib/ids.js';
import type { DiagramRow } from '../diagrams/service.js';
import {
  EVENTS,
  type DeliveryResult,
  type DiagramEvent,
  type Envelope,
  type Integration,
  type IntegrationEvent,
} from './types.js';
import { webhook } from './webhook.js';

const REGISTRY = new Map<string, Integration>([[webhook.kind, webhook]]);
const MAX_PER_COMPANY = 10;
const KEEP_DELIVERIES = 50;

export const listKinds = () =>
  [...REGISTRY.values()].map((i) => ({
    kind: i.kind,
    label: i.label,
    description: i.description,
    usesSecret: i.usesSecret,
  }));

const kindOf = (kind: string): Integration => {
  const found = REGISTRY.get(kind);
  if (!found) throw badRequest(`Unknown integration type "${kind}"`);
  return found;
};

interface IntegrationRow {
  id: string;
  company_id: string;
  kind: string;
  name: string;
  config: Record<string, unknown>;
  secret_enc: string | null;
  events: string[];
  enabled: boolean;
  created_by_name: string | null;
  created_at: Date;
  updated_at: Date;
}

const secretContext = (companyId: string, id: string) => `integration:${companyId}:${id}`;

const toDto = (r: IntegrationRow) => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  config: r.config,
  hasSecret: r.secret_enc !== null,
  events: r.events,
  enabled: r.enabled,
  createdByName: r.created_by_name,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const eventList = z.array(z.enum(EVENTS)).min(1).max(EVENTS.length);

export const createIntegrationBody = z.object({
  kind: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(80),
  config: z.record(z.string(), z.unknown()),
  events: eventList,
});

export const updateIntegrationBody = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  events: eventList.optional(),
  enabled: z.boolean().optional(),
  rotateSecret: z.boolean().optional(),
});

const load = async (ctx: AppContext, companyId: string, id: string): Promise<IntegrationRow> => {
  const row = await ctx.db.one<IntegrationRow>(
    'SELECT * FROM integrations WHERE id = $1 AND company_id = $2',
    [id, companyId],
  );
  if (!row) throw notFound('Integration');
  return row;
};

const parseConfig = (impl: Integration, ctx: AppContext, config: Record<string, unknown>) => {
  const parsed = impl.configSchema.safeParse(config);
  if (!parsed.success)
    throw badRequest(
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  impl.validate(parsed.data, ctx);
  return parsed.data;
};

type Me = AuthUser & { companyId: string };

export async function listIntegrations(ctx: AppContext, me: Me) {
  const rows = await ctx.db.query<IntegrationRow>(
    'SELECT * FROM integrations WHERE company_id = $1 ORDER BY created_at',
    [me.companyId],
  );
  return rows.map(toDto);
}

export async function createIntegration(
  ctx: AppContext,
  me: Me,
  input: z.infer<typeof createIntegrationBody>,
) {
  const impl = kindOf(input.kind);
  const config = parseConfig(impl, ctx, input.config);
  const count = await ctx.db.one<{ n: number }>(
    'SELECT count(*)::int AS n FROM integrations WHERE company_id = $1',
    [me.companyId],
  );
  if ((count?.n ?? 0) >= MAX_PER_COMPANY)
    throw badRequest(`A company can have at most ${MAX_PER_COMPANY} integrations`);
  const id = newId();
  const secret = impl.usesSecret ? `whsec_${randomToken(24)}` : null;
  const now = ctx.now();
  await ctx.db.tx(async (q) => {
    await q.query(
      `INSERT INTO integrations (id, company_id, kind, name, config, secret_enc, events, enabled, created_by_name, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$9)`,
      [
        id,
        me.companyId,
        input.kind,
        input.name,
        JSON.stringify(config),
        secret ? encryptSecret(ctx.secretKey, secret, secretContext(me.companyId, id)) : null,
        JSON.stringify(input.events),
        me.displayName,
        now,
      ],
    );
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'integration.create',
      targetType: 'integration',
      targetId: id,
      details: { kind: input.kind, name: input.name },
    });
  });
  return { integration: toDto(await load(ctx, me.companyId, id)), secret };
}

export async function updateIntegration(
  ctx: AppContext,
  me: Me,
  id: string,
  input: z.infer<typeof updateIntegrationBody>,
) {
  const row = await load(ctx, me.companyId, id);
  const impl = kindOf(row.kind);
  const config = input.config ? parseConfig(impl, ctx, input.config) : row.config;
  const secret = input.rotateSecret && impl.usesSecret ? `whsec_${randomToken(24)}` : null;
  await ctx.db.tx(async (q) => {
    await q.query(
      `UPDATE integrations SET name = $3, config = $4, events = $5, enabled = $6,
         secret_enc = COALESCE($7, secret_enc), updated_at = $8
       WHERE id = $1 AND company_id = $2`,
      [
        id,
        me.companyId,
        input.name ?? row.name,
        JSON.stringify(config),
        JSON.stringify(input.events ?? row.events),
        input.enabled ?? row.enabled,
        secret ? encryptSecret(ctx.secretKey, secret, secretContext(me.companyId, id)) : null,
        ctx.now(),
      ],
    );
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'integration.update',
      targetType: 'integration',
      targetId: id,
      details: {
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(secret ? { secretRotated: true } : {}),
      },
    });
  });
  return { integration: toDto(await load(ctx, me.companyId, id)), secret };
}

export async function deleteIntegration(ctx: AppContext, me: Me, id: string) {
  const row = await load(ctx, me.companyId, id);
  await ctx.db.tx(async (q) => {
    await q.query('DELETE FROM integrations WHERE id = $1', [id]);
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'integration.delete',
      targetType: 'integration',
      targetId: id,
      details: { kind: row.kind, name: row.name },
    });
  });
}

export async function listDeliveries(ctx: AppContext, me: Me, id: string) {
  await load(ctx, me.companyId, id);
  const rows = await ctx.db.query<{
    id: string;
    event: string;
    ok: boolean;
    http_status: number | null;
    error: string | null;
    duration_ms: number;
    created_at: Date;
  }>(
    `SELECT id::text AS id, event, ok, http_status, error, duration_ms, created_at
     FROM integration_deliveries WHERE integration_id = $1 ORDER BY id DESC LIMIT ${KEEP_DELIVERIES}`,
    [id],
  );
  return rows.map((r) => ({
    id: r.id,
    event: r.event,
    ok: r.ok,
    httpStatus: r.http_status,
    error: r.error,
    durationMs: r.duration_ms,
    createdAt: r.created_at,
  }));
}

const diagramUrl = (ctx: AppContext, id: string): string | null =>
  ctx.config.PUBLIC_URL ? `${ctx.config.PUBLIC_URL.replace(/\/+$/, '')}/diagrams/${id}` : null;

async function deliverOne(
  ctx: AppContext,
  row: IntegrationRow,
  envelope: Envelope,
): Promise<DeliveryResult> {
  const impl = REGISTRY.get(row.kind);
  const started = Date.now();
  let result: DeliveryResult;
  if (!impl) {
    result = { ok: false, error: 'This integration type is no longer available' };
  } else {
    try {
      const secret = row.secret_enc
        ? decryptSecret(ctx.secretKey, row.secret_enc, secretContext(row.company_id, row.id))
        : null;
      result = await impl.deliver({ ctx, config: row.config, secret, envelope });
    } catch {
      result = { ok: false, error: 'Delivery failed unexpectedly' };
    }
  }
  await ctx.db.query(
    `INSERT INTO integration_deliveries (integration_id, company_id, event, ok, http_status, error, duration_ms, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      row.id,
      row.company_id,
      envelope.event,
      result.ok,
      result.httpStatus ?? null,
      result.error ?? null,
      Date.now() - started,
      ctx.now(),
    ],
  );
  await ctx.db.query(
    `DELETE FROM integration_deliveries WHERE integration_id = $1 AND id NOT IN
       (SELECT id FROM integration_deliveries WHERE integration_id = $1 ORDER BY id DESC LIMIT ${KEEP_DELIVERIES})`,
    [row.id],
  );
  return result;
}

const envelopeFor = (
  ctx: AppContext,
  event: IntegrationEvent,
  actor: string | null,
  diagram?: DiagramRow,
  change?: Envelope['change'],
): Envelope => ({
  id: newId(),
  event,
  createdAt: ctx.now().toISOString(),
  actor,
  ...(diagram
    ? {
        diagram: {
          id: diagram.id,
          title: diagram.title,
          kind: diagram.kind,
          status: diagram.status,
          version: diagram.version,
          url: diagramUrl(ctx, diagram.id),
        },
      }
    : {}),
  ...(change ? { change } : {}),
});

/** Sends a test ping and returns the receiver's answer. */
export async function testIntegration(ctx: AppContext, me: Me, id: string) {
  const row = await load(ctx, me.companyId, id);
  return deliverOne(ctx, row, envelopeFor(ctx, 'ping', me.displayName));
}

/**
 * Tells every enabled integration of the company that subscribed to `event`.
 * Never throws and is not awaited by callers: an unreachable receiver must not affect the user's action.
 */
export async function dispatch(
  ctx: AppContext,
  companyId: string,
  event: DiagramEvent,
  actor: string | null,
  diagram: DiagramRow,
  change?: Envelope['change'],
): Promise<void> {
  try {
    const rows = await ctx.db.query<IntegrationRow>(
      `SELECT * FROM integrations WHERE company_id = $1 AND enabled AND events @> $2::jsonb`,
      [companyId, JSON.stringify([event])],
    );
    await Promise.allSettled(
      rows.map((row) => deliverOne(ctx, row, envelopeFor(ctx, event, actor, diagram, change))),
    );
  } catch {
    /* integrations are best-effort */
  }
}
