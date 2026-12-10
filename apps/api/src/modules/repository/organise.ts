import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext, AuthUser } from '../../context.js';
import { audit } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import { newId } from '../../lib/ids.js';
import { loadDiagram } from '../diagrams/service.js';

export const MAX_TAGS = 20;
const TAG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _./:+-]{0,38}$/u;
const HIGHLIGHT_OPEN = '⟦';
const HIGHLIGHT_CLOSE = '⟧';

/** Lower-cases and tidies a tag; returns null when it is not acceptable. */
export function normaliseTag(input: string): string | null {
  const tag = input.trim().replace(/\s+/g, ' ').toLowerCase();
  return TAG_PATTERN.test(tag) ? tag : null;
}

/**
 * Turns free text into a PostgreSQL prefix query ("pay gat" -> "pay:* & gat:*").
 * Only letters and digits survive, so user input can never inject query operators.
 */
export function toTsQuery(text: string): string | null {
  const tokens = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
  return tokens.length ? tokens.map((t) => `${t}:*`).join(' & ') : null;
}

const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export const listQuery = z.object({
  q: z.string().max(200).optional(),
  status: z.enum(['draft', 'in_review', 'approved']).optional(),
  /** A category id, or "none" for diagrams without one. */
  categoryId: z.string().max(100).optional(),
  tag: z.string().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type ListQuery = z.infer<typeof listQuery>;

interface ListRow {
  id: string;
  title: string;
  kind: string;
  status: string;
  category_id: string | null;
  version: number;
  node_count: number;
  updated_by_name: string | null;
  updated_at: Date;
  snippet?: string | null;
}

export async function listDiagrams(ctx: AppContext, companyId: string, filter: ListQuery) {
  const params: unknown[] = [companyId];
  const where = ['d.company_id = $1'];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (filter.status) where.push(`d.status = ${add(filter.status)}`);
  if (filter.categoryId === 'none') where.push('d.category_id IS NULL');
  else if (filter.categoryId) where.push(`d.category_id = ${add(filter.categoryId)}`);
  if (filter.tag) {
    const tag = normaliseTag(filter.tag);
    where.push(
      `EXISTS (SELECT 1 FROM diagram_tags t WHERE t.diagram_id = d.id AND t.tag = ${add(tag ?? '')})`,
    );
  }
  let rank = '0::real';
  let snippet = 'NULL';
  const query = filter.q ? toTsQuery(filter.q) : null;
  if (filter.q?.trim() && !query) where.push('FALSE');
  if (query) {
    const ts = add(query);
    const like = add(`${escapeLike(filter.q?.trim().toLowerCase() ?? '')}%`);
    const vector = `to_tsvector('simple', d.search_text)`;
    const tsq = `to_tsquery('simple', ${ts}::text)`;
    where.push(
      `(${vector} @@ ${tsq} OR EXISTS (SELECT 1 FROM diagram_tags t WHERE t.diagram_id = d.id AND t.tag LIKE ${like}))`,
    );
    rank = `ts_rank(${vector}, ${tsq})`;
    snippet = `ts_headline('simple', d.search_text, ${tsq}, 'StartSel=${HIGHLIGHT_OPEN}, StopSel=${HIGHLIGHT_CLOSE}, MaxFragments=1, MaxWords=20, MinWords=6')`;
  }
  const limit = add(filter.limit);
  const rows = await ctx.db.query<ListRow>(
    `SELECT d.id, d.title, d.kind, d.status, d.category_id, d.version, d.updated_by_name, d.updated_at,
            jsonb_array_length(d.model->'nodes') AS node_count, ${snippet} AS snippet
     FROM diagrams d WHERE ${where.join(' AND ')}
     ORDER BY ${rank} DESC, d.updated_at DESC LIMIT ${limit}`,
    params,
  );
  const tags = rows.length
    ? await ctx.db.query<{ diagram_id: string; tag: string }>(
        'SELECT diagram_id, tag FROM diagram_tags WHERE company_id = $1 AND diagram_id = ANY($2::text[]) ORDER BY tag',
        [companyId, rows.map((r) => r.id)],
      )
    : [];
  const byDiagram = new Map<string, string[]>();
  for (const t of tags)
    byDiagram.set(t.diagram_id, [...(byDiagram.get(t.diagram_id) ?? []), t.tag]);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    kind: r.kind,
    status: r.status,
    categoryId: r.category_id,
    version: r.version,
    nodeCount: r.node_count,
    updatedByName: r.updated_by_name,
    updatedAt: r.updated_at,
    tags: byDiagram.get(r.id) ?? [],
    ...(r.snippet ? { snippet: r.snippet } : {}),
  }));
}

export async function setTags(
  ctx: AppContext,
  user: AuthUser & { companyId: string },
  diagramId: string,
  input: string[],
): Promise<string[]> {
  const tags: string[] = [];
  for (const raw of input) {
    const tag = normaliseTag(raw);
    if (!tag) throw badRequest(`Invalid tag "${raw.slice(0, 40)}"`);
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > MAX_TAGS) throw badRequest(`A diagram can have at most ${MAX_TAGS} tags`);
  await ctx.db.tx(async (q) => {
    await loadDiagram(q, user.companyId, diagramId, true);
    await q.query('DELETE FROM diagram_tags WHERE diagram_id = $1', [diagramId]);
    for (const tag of tags) {
      await q.query('INSERT INTO diagram_tags (diagram_id, company_id, tag) VALUES ($1,$2,$3)', [
        diagramId,
        user.companyId,
        tag,
      ]);
    }
    await audit(q, {
      companyId: user.companyId,
      user,
      action: 'diagram.tags',
      targetType: 'diagram',
      targetId: diagramId,
      details: { tags },
    });
  });
  return tags.sort();
}

export const categoryBody = z.object({ name: z.string().trim().min(1).max(80) });
export const tagsBody = z.object({ tags: z.array(z.string().max(80)).max(50) });

export function organiseRoutes(app: FastifyInstance): void {
  const { ctx } = app;

  app.get('/api/tags', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const rows = await ctx.db.query<{ tag: string; count: number }>(
      `SELECT tag, COUNT(*)::int AS count FROM diagram_tags WHERE company_id = $1 GROUP BY tag ORDER BY count DESC, tag LIMIT 200`,
      [me.companyId],
    );
    return { tags: rows };
  });

  app.get('/api/diagrams/:id/tags', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    await loadDiagram(ctx.db, me.companyId, id);
    const rows = await ctx.db.query<{ tag: string }>(
      'SELECT tag FROM diagram_tags WHERE diagram_id = $1 AND company_id = $2 ORDER BY tag',
      [id, me.companyId],
    );
    return { tags: rows.map((r) => r.tag) };
  });

  app.put('/api/diagrams/:id/tags', { preHandler: guard('diagrams.write') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    const body = parse(tagsBody, request.body);
    return { tags: await setTags(ctx, me, id, body.tags) };
  });

  app.get('/api/categories', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const rows = await ctx.db.query<{ id: string; name: string; count: number }>(
      `SELECT c.id, c.name, COUNT(d.id)::int AS count FROM categories c
       LEFT JOIN diagrams d ON d.category_id = c.id WHERE c.company_id = $1 GROUP BY c.id, c.name ORDER BY lower(c.name)`,
      [me.companyId],
    );
    return { categories: rows };
  });

  app.post('/api/categories', { preHandler: guard('diagrams.write') }, async (request, reply) => {
    const me = companyUser(request);
    const { name } = parse(categoryBody, request.body);
    const id = newId();
    await ctx.db.tx(async (q) => {
      const dup = await q.one(
        'SELECT 1 AS x FROM categories WHERE company_id = $1 AND lower(name) = lower($2)',
        [me.companyId, name],
      );
      if (dup) throw conflict('A category with that name already exists');
      await q.query('INSERT INTO categories (id, company_id, name) VALUES ($1,$2,$3)', [
        id,
        me.companyId,
        name,
      ]);
      await audit(q, {
        companyId: me.companyId,
        user: me,
        action: 'category.create',
        targetType: 'category',
        targetId: id,
        details: { name },
      });
    });
    void reply.code(201);
    return { category: { id, name, count: 0 } };
  });

  app.patch('/api/categories/:id', { preHandler: guard('settings.manage') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    const { name } = parse(categoryBody, request.body);
    await ctx.db.tx(async (q) => {
      const dup = await q.one(
        'SELECT 1 AS x FROM categories WHERE company_id = $1 AND lower(name) = lower($2) AND id <> $3',
        [me.companyId, name, id],
      );
      if (dup) throw conflict('A category with that name already exists');
      const done = await q.query(
        'UPDATE categories SET name = $3 WHERE id = $1 AND company_id = $2 RETURNING id',
        [id, me.companyId, name],
      );
      if (done.length === 0) throw notFound('Category');
      await audit(q, {
        companyId: me.companyId,
        user: me,
        action: 'category.rename',
        targetType: 'category',
        targetId: id,
        details: { name },
      });
    });
    return { ok: true };
  });

  app.delete('/api/categories/:id', { preHandler: guard('settings.manage') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    await ctx.db.tx(async (q) => {
      const done = await q.query(
        'DELETE FROM categories WHERE id = $1 AND company_id = $2 RETURNING name',
        [id, me.companyId],
      );
      if (done.length === 0) throw notFound('Category');
      await audit(q, {
        companyId: me.companyId,
        user: me,
        action: 'category.delete',
        targetType: 'category',
        targetId: id,
        details: { name: done[0]?.name },
      });
    });
    return { ok: true };
  });
}
