import {
  LLMError,
  PROVIDER_IDS,
  PROVIDER_INFO,
  createProvider,
  estimateCostUsd,
  listModels,
  testConnection,
  validateSettings,
  type CompletionRequest,
  type CompletionResult,
  type ConnectionTestResult,
  type LLMProvider,
  type ModelList,
  type ProviderId,
  type ProviderSettings,
} from '@bigpicture/llm';
import type { AppContext, AuthUser } from '../../context.js';
import { audit } from '../../lib/audit.js';
import { decryptSecret, encryptSecret, keyHint } from '../../lib/crypto.js';
import { HttpError, badRequest, conflict } from '../../lib/errors.js';

interface ProviderRow {
  company_id: string;
  provider: ProviderId;
  model: string | null;
  endpoint: string | null;
  deployment: string | null;
  api_version: string | null;
  key_enc: string | null;
  key_hint: string | null;
  is_default: boolean;
  updated_at: Date;
}

export interface ProviderSettingsInput {
  /** Omit to keep the stored key. */
  apiKey?: string | undefined;
  model?: string | undefined;
  endpoint?: string | undefined;
  deployment?: string | undefined;
  apiVersion?: string | undefined;
}

const aad = (companyId: string, provider: string) => `${companyId}:${provider}`;

function rowToSettings(ctx: AppContext, row: ProviderRow): ProviderSettings {
  return {
    provider: row.provider,
    apiKey: row.key_enc
      ? decryptSecret(ctx.secretKey, row.key_enc, aad(row.company_id, row.provider))
      : undefined,
    model: row.model ?? undefined,
    endpoint: row.endpoint ?? undefined,
    deployment: row.deployment ?? undefined,
    apiVersion: row.api_version ?? undefined,
  };
}

const llmOptions = (ctx: AppContext) => ({
  allowPrivateEndpoints: ctx.config.AI_ALLOW_PRIVATE_ENDPOINTS,
  ...(ctx.llmFetch ? { fetch: ctx.llmFetch } : {}),
});

export async function listProviders(ctx: AppContext, companyId: string) {
  const rows = await ctx.db.query<ProviderRow>('SELECT * FROM ai_providers WHERE company_id = $1', [
    companyId,
  ]);
  const byId = new Map(rows.map((r) => [r.provider, r]));
  return PROVIDER_IDS.map((id) => {
    const info = PROVIDER_INFO[id];
    const row = byId.get(id);
    return {
      ...info,
      configured: Boolean(row),
      isDefault: row?.is_default ?? false,
      settings: row
        ? {
            model: row.model,
            endpoint: row.endpoint,
            deployment: row.deployment,
            apiVersion: row.api_version,
            hasKey: Boolean(row.key_enc),
            keyHint: row.key_hint,
            updatedAt: row.updated_at,
          }
        : null,
    };
  });
}

export async function aiStatus(ctx: AppContext, companyId: string) {
  const row = await ctx.db.one<ProviderRow>(
    'SELECT * FROM ai_providers WHERE company_id = $1 AND is_default',
    [companyId],
  );
  return {
    configured: Boolean(row),
    provider: row?.provider ?? null,
    label: row ? PROVIDER_INFO[row.provider].label : null,
    supportsVision: row ? PROVIDER_INFO[row.provider].supportsVision : false,
  };
}

export async function saveProvider(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  provider: ProviderId,
  input: ProviderSettingsInput,
): Promise<void> {
  const info = PROVIDER_INFO[provider];
  if (!info.implemented) throw badRequest(`${info.label} is not implemented yet`);
  const existing = await ctx.db.one<ProviderRow>(
    'SELECT * FROM ai_providers WHERE company_id = $1 AND provider = $2',
    [me.companyId, provider],
  );
  const stored = existing ? rowToSettings(ctx, existing) : undefined;
  const apiKey = input.apiKey?.trim() || stored?.apiKey;
  const merged: ProviderSettings = {
    provider,
    apiKey:
      info.required.includes('apiKey') || info.optional.includes('apiKey') ? apiKey : undefined,
    model: input.model?.trim() || undefined,
    endpoint: input.endpoint?.trim() || undefined,
    deployment: input.deployment?.trim() || undefined,
    apiVersion: input.apiVersion?.trim() || undefined,
  };
  const problems = validateSettings(merged, {
    allowPrivateEndpoints: ctx.config.AI_ALLOW_PRIVATE_ENDPOINTS,
  });
  if (problems.length) throw badRequest(problems.join('; '), problems);

  const keyEnc = merged.apiKey
    ? input.apiKey?.trim()
      ? encryptSecret(ctx.secretKey, merged.apiKey, aad(me.companyId, provider))
      : (existing?.key_enc ?? null)
    : null;
  const hint = merged.apiKey
    ? input.apiKey?.trim()
      ? keyHint(merged.apiKey)
      : (existing?.key_hint ?? null)
    : null;

  await ctx.db.tx(async (q) => {
    const anyDefault = await q.one(
      'SELECT 1 AS x FROM ai_providers WHERE company_id = $1 AND is_default',
      [me.companyId],
    );
    await q.query(
      `INSERT INTO ai_providers (company_id, provider, model, endpoint, deployment, api_version, key_enc, key_hint, is_default, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (company_id, provider) DO UPDATE SET model = $3, endpoint = $4, deployment = $5,
         api_version = $6, key_enc = $7, key_hint = $8, updated_by = $10, updated_at = $11`,
      [
        me.companyId,
        provider,
        merged.model ?? null,
        merged.endpoint ?? null,
        merged.deployment ?? null,
        merged.apiVersion ?? null,
        keyEnc,
        hint,
        !anyDefault,
        me.id,
        ctx.now(),
      ],
    );
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'ai.provider.save',
      targetType: 'ai_provider',
      targetId: provider,
      details: { keyChanged: Boolean(input.apiKey?.trim()), model: merged.model ?? null },
    });
  });
}

export async function deleteProvider(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  provider: ProviderId,
): Promise<boolean> {
  return ctx.db.tx(async (q) => {
    const row = await q.one<ProviderRow>(
      'DELETE FROM ai_providers WHERE company_id = $1 AND provider = $2 RETURNING *',
      [me.companyId, provider],
    );
    if (!row) return false;
    if (row.is_default) {
      await q.query(
        `UPDATE ai_providers SET is_default = true WHERE company_id = $1
           AND provider = (SELECT provider FROM ai_providers WHERE company_id = $1 ORDER BY updated_at DESC LIMIT 1)`,
        [me.companyId],
      );
    }
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'ai.provider.delete',
      targetType: 'ai_provider',
      targetId: provider,
    });
    return true;
  });
}

export async function setDefaultProvider(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  provider: ProviderId,
): Promise<boolean> {
  return ctx.db.tx(async (q) => {
    const row = await q.one(
      'SELECT 1 AS x FROM ai_providers WHERE company_id = $1 AND provider = $2',
      [me.companyId, provider],
    );
    if (!row) return false;
    await q.query('UPDATE ai_providers SET is_default = false WHERE company_id = $1', [
      me.companyId,
    ]);
    await q.query(
      'UPDATE ai_providers SET is_default = true WHERE company_id = $1 AND provider = $2',
      [me.companyId, provider],
    );
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'ai.provider.default',
      targetType: 'ai_provider',
      targetId: provider,
    });
    return true;
  });
}

/** Maps provider failures to API errors without exposing provider internals. */
export function toHttpError(err: unknown): unknown {
  if (!(err instanceof LLMError)) return err;
  switch (err.kind) {
    case 'auth':
      return new HttpError(
        502,
        'ai_auth',
        `The AI provider rejected the credentials: ${err.message}`,
      );
    case 'rate_limit':
      return new HttpError(429, 'ai_rate_limited', 'The AI provider is rate limiting requests');
    case 'timeout':
      return new HttpError(504, 'ai_timeout', err.message);
    case 'invalid_output':
      return new HttpError(502, 'ai_invalid_output', err.message);
    case 'config':
    case 'not_implemented':
      return badRequest(err.message);
    default:
      return new HttpError(502, 'ai_error', err.message);
  }
}

/** Wraps a provider so every call is rate limited and recorded in `ai_usage`. */
class TrackedProvider implements LLMProvider {
  readonly id: ProviderId;
  readonly label: string;
  readonly supportsVision: boolean;

  constructor(
    private readonly ctx: AppContext,
    private readonly inner: LLMProvider,
    private readonly companyId: string,
    private readonly userId: string | null,
    private readonly purpose: string,
  ) {
    this.id = inner.id;
    this.label = inner.label;
    this.supportsVision = inner.supportsVision;
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    this.ctx.aiLimiter.consume(this.companyId);
    const started = Date.now();
    try {
      const result = await this.inner.complete(request);
      await this.record(true, result.model, result.usage, null, started);
      return result;
    } catch (err) {
      const kind = err instanceof LLMError ? err.kind : 'unexpected';
      await this.record(false, undefined, { inputTokens: 0, outputTokens: 0 }, kind, started);
      throw toHttpError(err);
    }
  }

  private async record(
    ok: boolean,
    model: string | undefined,
    usage: { inputTokens: number; outputTokens: number },
    errorKind: string | null,
    started: number,
  ): Promise<void> {
    await this.ctx.db.query(
      `INSERT INTO ai_usage (company_id, user_id, provider, model, purpose, input_tokens, output_tokens, cost_usd, ok, error_kind, duration_ms, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        this.companyId,
        this.userId,
        this.id,
        model ?? null,
        this.purpose,
        usage.inputTokens,
        usage.outputTokens,
        estimateCostUsd(model, usage),
        ok,
        errorKind,
        Date.now() - started,
        this.ctx.now(),
      ],
    );
  }
}

/**
 * Returns the company's provider (default, or the one named) with usage tracking.
 * This is what every AI feature should call.
 */
export async function getProvider(
  ctx: AppContext,
  me: Pick<AuthUser, 'id'> & { companyId: string },
  purpose: string,
  providerId?: ProviderId,
): Promise<LLMProvider> {
  const row = providerId
    ? await ctx.db.one<ProviderRow>(
        'SELECT * FROM ai_providers WHERE company_id = $1 AND provider = $2',
        [me.companyId, providerId],
      )
    : await ctx.db.one<ProviderRow>(
        'SELECT * FROM ai_providers WHERE company_id = $1 AND is_default',
        [me.companyId],
      );
  if (!row) {
    throw conflict(
      providerId
        ? 'That AI provider is not configured for your company'
        : 'No AI provider is configured. An administrator can add one under Settings → AI.',
    );
  }
  try {
    const inner = createProvider(rowToSettings(ctx, row), llmOptions(ctx));
    return new TrackedProvider(ctx, inner, me.companyId, me.id, purpose);
  } catch (err) {
    throw toHttpError(err);
  }
}

/** Tests saved settings, optionally overlaid with unsaved edits from the form. */
export async function testProvider(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  provider: ProviderId,
  overrides: ProviderSettingsInput,
): Promise<ConnectionTestResult> {
  const info = PROVIDER_INFO[provider];
  if (!info.implemented)
    return { ok: false, message: `${info.label} is not implemented yet`, latencyMs: 0 };
  const row = await ctx.db.one<ProviderRow>(
    'SELECT * FROM ai_providers WHERE company_id = $1 AND provider = $2',
    [me.companyId, provider],
  );
  const stored = row ? rowToSettings(ctx, row) : undefined;
  const settings: ProviderSettings = {
    provider,
    apiKey: overrides.apiKey?.trim() || stored?.apiKey,
    model: overrides.model?.trim() || stored?.model,
    endpoint: overrides.endpoint?.trim() || stored?.endpoint,
    deployment: overrides.deployment?.trim() || stored?.deployment,
    apiVersion: overrides.apiVersion?.trim() || stored?.apiVersion,
  };
  const problems = validateSettings(settings, {
    allowPrivateEndpoints: ctx.config.AI_ALLOW_PRIVATE_ENDPOINTS,
  });
  if (problems.length) return { ok: false, message: problems.join('; '), latencyMs: 0 };
  const tracked = new TrackedProvider(
    ctx,
    createProvider(settings, llmOptions(ctx)),
    me.companyId,
    me.id,
    'connection-test',
  );
  // Limiter errors are the only thing TrackedProvider throws as HttpError besides mapped provider errors.
  return testConnection({
    id: tracked.id,
    label: tracked.label,
    supportsVision: tracked.supportsVision,
    complete: async (req) => {
      try {
        return await tracked.complete(req);
      } catch (err) {
        if (err instanceof HttpError) throw new LLMError('bad_request', err.message);
        throw err;
      }
    },
  });
}

/**
 * Lists the models a provider offers, using the key and endpoint from the form or, when the form
 * leaves them blank, the saved ones. Falls back to suggestions and never exposes the key.
 */
export async function listProviderModels(
  ctx: AppContext,
  companyId: string,
  provider: ProviderId,
  overrides: ProviderSettingsInput,
): Promise<ModelList> {
  const row = await ctx.db.one<ProviderRow>(
    'SELECT * FROM ai_providers WHERE company_id = $1 AND provider = $2',
    [companyId, provider],
  );
  const stored = row ? rowToSettings(ctx, row) : undefined;
  return listModels(
    {
      provider,
      apiKey: overrides.apiKey?.trim() || stored?.apiKey,
      endpoint: overrides.endpoint?.trim() || stored?.endpoint,
    },
    llmOptions(ctx),
  );
}

interface UsageRow {
  provider: string;
  model: string | null;
  purpose: string;
  calls: string | number;
  input_tokens: string | number | null;
  output_tokens: string | number | null;
  cost_usd: string | number | null;
  unpriced: string | number;
  failed: string | number;
}

export async function usageSummary(ctx: AppContext, companyId: string, days: number) {
  const since = new Date(ctx.now().getTime() - days * 86_400_000);
  const rows = await ctx.db.query<UsageRow>(
    `SELECT provider, model, purpose, COUNT(*) AS calls, SUM(input_tokens) AS input_tokens,
            SUM(output_tokens) AS output_tokens, SUM(cost_usd) AS cost_usd,
            COUNT(*) FILTER (WHERE cost_usd IS NULL AND ok) AS unpriced,
            COUNT(*) FILTER (WHERE NOT ok) AS failed
     FROM ai_usage WHERE company_id = $1 AND created_at >= $2
     GROUP BY provider, model, purpose ORDER BY provider, model, purpose`,
    [companyId, since],
  );
  const items = rows.map((r) => ({
    provider: r.provider,
    model: r.model,
    purpose: r.purpose,
    calls: Number(r.calls),
    inputTokens: Number(r.input_tokens ?? 0),
    outputTokens: Number(r.output_tokens ?? 0),
    costUsd: r.cost_usd === null ? null : Number(r.cost_usd),
    unpricedCalls: Number(r.unpriced),
    failedCalls: Number(r.failed),
  }));
  return {
    days,
    totals: {
      calls: items.reduce((a, i) => a + i.calls, 0),
      failedCalls: items.reduce((a, i) => a + i.failedCalls, 0),
      inputTokens: items.reduce((a, i) => a + i.inputTokens, 0),
      outputTokens: items.reduce((a, i) => a + i.outputTokens, 0),
      costUsd: Math.round(items.reduce((a, i) => a + (i.costUsd ?? 0), 0) * 1e6) / 1e6,
      unpricedCalls: items.reduce((a, i) => a + i.unpricedCalls, 0),
    },
    items,
    note: 'Costs are estimates from public list prices; models without a known price are not costed.',
  };
}
