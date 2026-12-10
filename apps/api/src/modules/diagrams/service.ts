import {
  parseDiagram,
  searchText,
  type Diagram,
  type DiagramKind,
} from '@bigpicture/diagram-model';
import type { AppContext, AuthUser } from '../../context.js';
import type { Queryable } from '../../db/types.js';
import { audit } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { dispatch } from '../integrations/service.js';

export const AUTO_SNAPSHOT_MS = 5 * 60 * 1000;

export interface DiagramRow {
  id: string;
  company_id: string;
  title: string;
  kind: string;
  status: 'draft' | 'in_review' | 'approved';
  category_id: string | null;
  model: Diagram;
  version: number;
  created_by_name: string | null;
  updated_by_name: string | null;
  status_note: string | null;
  status_by_name: string | null;
  status_at: Date | null;
  approved_version: number | null;
  created_at: Date;
  updated_at: Date;
}

export const toDiagramDto = (r: DiagramRow) => ({
  id: r.id,
  title: r.title,
  kind: r.kind,
  status: r.status,
  categoryId: r.category_id,
  version: r.version,
  model: r.model,
  createdByName: r.created_by_name,
  updatedByName: r.updated_by_name,
  statusNote: r.status_note,
  statusByName: r.status_by_name,
  statusAt: r.status_at,
  approvedVersion: r.approved_version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function validateModel(input: unknown): Diagram {
  const result = parseDiagram(input);
  if (!result.ok)
    throw badRequest(`Invalid diagram: ${result.errors.slice(0, 5).join('; ')}`, result.errors);
  return result.diagram;
}

/** Plain text used by full-text search (NUL cannot be stored in PostgreSQL text). */
export const searchCorpus = (model: Diagram): string =>
  searchText(model).replaceAll('\u0000', '').slice(0, 200_000);

export async function loadDiagram(
  q: Queryable,
  companyId: string,
  id: string,
  forUpdate = false,
): Promise<DiagramRow> {
  const row = await q.one<DiagramRow>(
    `SELECT * FROM diagrams WHERE id = $1 AND company_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, companyId],
  );
  if (!row) throw notFound('Diagram');
  return row;
}

export async function snapshot(
  ctx: AppContext,
  q: Queryable,
  row: Pick<DiagramRow, 'id' | 'company_id' | 'version' | 'model'>,
  kind: 'auto' | 'manual' | 'restore' | 'ai' | 'import',
  user: AuthUser | null,
  label?: string,
): Promise<void> {
  await q.query(
    `INSERT INTO diagram_versions (id, diagram_id, company_id, version, model, label, kind, author_id, author_name, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (diagram_id, version) DO UPDATE SET model = EXCLUDED.model, label = COALESCE(EXCLUDED.label, diagram_versions.label), kind = EXCLUDED.kind`,
    [
      newId(),
      row.id,
      row.company_id,
      row.version,
      JSON.stringify(row.model),
      label ?? null,
      kind,
      user?.id ?? null,
      user?.displayName ?? null,
      ctx.now(),
    ],
  );
}

export async function createDiagram(
  ctx: AppContext,
  user: AuthUser & { companyId: string },
  input: {
    title: string;
    kind?: DiagramKind;
    model?: unknown;
    versionKind?: 'auto' | 'import' | 'ai';
    label?: string;
  },
): Promise<DiagramRow> {
  const base = input.model
    ? validateModel(input.model)
    : validateModel({ title: input.title, kind: input.kind ?? 'generic' });
  const title = input.title.trim() || base.title;
  const model: Diagram = { ...base, title, kind: input.kind ?? base.kind };
  const id = newId();
  const now = ctx.now();
  const created = await ctx.db.tx(async (q) => {
    await q.query(
      `INSERT INTO diagrams (id, company_id, title, kind, model, created_by, created_by_name, updated_by, updated_by_name, created_at, updated_at, search_text)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$6,$7,$8,$8,$9)`,
      [
        id,
        user.companyId,
        title,
        model.kind,
        JSON.stringify(model),
        user.id,
        user.displayName,
        now,
        searchCorpus(model),
      ],
    );
    const row = await loadDiagram(q, user.companyId, id);
    await snapshot(ctx, q, row, input.versionKind ?? 'auto', user, input.label ?? 'Created');
    await audit(q, {
      companyId: user.companyId,
      user,
      action: 'diagram.create',
      targetType: 'diagram',
      targetId: id,
      details: { title },
    });
    return row;
  });
  void dispatch(ctx, user.companyId, 'diagram.created', user.displayName, created);
  return created;
}

export async function saveDiagram(
  ctx: AppContext,
  user: AuthUser & { companyId: string },
  id: string,
  /** A `baseVersion` of null skips the optimistic-concurrency check (live-collaboration server). */
  input: { model: unknown; baseVersion: number | null },
): Promise<DiagramRow> {
  const model = validateModel(input.model);
  return ctx.db.tx(async (q) => {
    const current = await loadDiagram(q, user.companyId, id, true);
    if (input.baseVersion !== null && current.version !== input.baseVersion) {
      throw conflict('This diagram was changed by someone else', {
        currentVersion: current.version,
      });
    }
    const next = { ...model, title: model.title.trim() || current.title };
    const version = current.version + 1;
    const now = ctx.now();
    // Editing approved or in-review content sends it back to draft so approvals stay meaningful.
    await q.query(
      `UPDATE diagrams SET model = $2, title = $3, kind = $4, version = $5, updated_at = $6, updated_by = $7, updated_by_name = $8,
         search_text = $9, status = 'draft'
       WHERE id = $1`,
      [
        id,
        JSON.stringify(next),
        next.title,
        next.kind,
        version,
        now,
        user.id,
        user.displayName,
        searchCorpus(next),
      ],
    );
    const row = await loadDiagram(q, user.companyId, id);
    const last = await q.one<{ created_at: Date }>(
      'SELECT created_at FROM diagram_versions WHERE diagram_id = $1 ORDER BY version DESC LIMIT 1',
      [id],
    );
    if (!last || now.getTime() - last.created_at.getTime() >= AUTO_SNAPSHOT_MS)
      await snapshot(ctx, q, row, 'auto', user);
    if (current.status !== 'draft') {
      await audit(q, {
        companyId: user.companyId,
        user,
        action: 'diagram.status',
        targetType: 'diagram',
        targetId: id,
        details: { from: current.status, to: 'draft', reason: 'edited' },
      });
    }
    await audit(q, {
      companyId: user.companyId,
      user,
      action: 'diagram.update',
      targetType: 'diagram',
      targetId: id,
      details: { version },
    });
    return row;
  });
}

export async function deleteDiagram(
  ctx: AppContext,
  user: AuthUser & { companyId: string },
  id: string,
): Promise<void> {
  await ctx.db.tx(async (q) => {
    const row = await loadDiagram(q, user.companyId, id, true);
    await q.query('DELETE FROM diagrams WHERE id = $1', [id]);
    await audit(q, {
      companyId: user.companyId,
      user,
      action: 'diagram.delete',
      targetType: 'diagram',
      targetId: id,
      details: { title: row.title },
    });
  });
}
