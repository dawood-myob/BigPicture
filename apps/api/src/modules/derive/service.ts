import { z } from 'zod';
import { describeDiagram, analyseDiagram, type Diagram } from '@bigpicture/diagram-model';
import { generateStructured } from '@bigpicture/llm';
import type { AppContext, AuthUser } from '../../context.js';
import { audit } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { getProvider } from '../ai/service.js';
import { loadDiagram } from '../diagrams/service.js';
import {
  ARTEFACT_KINDS,
  SPECS,
  isCodeKind,
  type ArtefactContent,
  type ArtefactKind,
  type Code,
} from './artefacts.js';

type Me = AuthUser & { companyId: string };

const MAX_PER_KIND = 10;
const CHECK_LIMIT = 40;

export const generateBody = z.object({ kind: z.enum(ARTEFACT_KINDS) });
export const listQuery = z.object({ kind: z.enum(ARTEFACT_KINDS).optional() });

interface ArtefactRow {
  id: string;
  diagram_id: string;
  company_id: string;
  kind: ArtefactKind;
  diagram_version: number;
  title: string;
  content: ArtefactContent;
  markdown: string;
  warnings: string[];
  dropped_refs: number;
  provider: string;
  model: string;
  created_by_name: string | null;
  created_at: Date;
}

const summaryOf = (r: ArtefactRow, currentVersion: number) => ({
  id: r.id,
  diagramId: r.diagram_id,
  kind: r.kind,
  diagramVersion: r.diagram_version,
  stale: r.diagram_version !== currentVersion,
  title: r.title,
  provider: r.provider,
  model: r.model,
  createdByName: r.created_by_name,
  createdAt: r.created_at,
});

export const toArtefactDto = (r: ArtefactRow, currentVersion: number) => ({
  ...summaryOf(r, currentVersion),
  markdown: r.markdown,
  warnings: r.warnings,
  droppedRefs: r.dropped_refs,
  files: isCodeKind(r.kind) ? (r.content as Code).files.map((f) => f.path) : [],
});

export async function listArtefacts(
  ctx: AppContext,
  me: Me,
  diagramId: string,
  kind?: ArtefactKind,
) {
  const diagram = await loadDiagram(ctx.db, me.companyId, diagramId);
  const rows = await ctx.db.query<ArtefactRow>(
    `SELECT id, diagram_id, company_id, kind, diagram_version, title, provider, model, created_by_name, created_at
     FROM diagram_artefacts
     WHERE diagram_id = $1 AND company_id = $2 AND ($3::text IS NULL OR kind = $3)
     ORDER BY created_at DESC`,
    [diagramId, me.companyId, kind ?? null],
  );
  return {
    currentVersion: diagram.version,
    status: diagram.status,
    artefacts: rows.map((r) => summaryOf(r, diagram.version)),
  };
}

export async function getArtefact(ctx: AppContext, me: Me, diagramId: string, id: string) {
  const diagram = await loadDiagram(ctx.db, me.companyId, diagramId);
  const row = await ctx.db.one<ArtefactRow>(
    'SELECT * FROM diagram_artefacts WHERE id = $1 AND diagram_id = $2 AND company_id = $3',
    [id, diagramId, me.companyId],
  );
  if (!row) throw notFound('Draft');
  return { row, currentVersion: diagram.version };
}

function diagramBlock(d: Diagram) {
  const described = describeDiagram(d);
  const checks = analyseDiagram(d).slice(0, CHECK_LIMIT);
  const checkText =
    checks.length === 0
      ? 'Automated checks: none of the structural checks found a problem.'
      : [
          'Automated checks (computed from the diagram, factual):',
          ...checks.map((c) => `- ${c.message}`),
        ].join('\n');
  return {
    text: `<diagram>\n${described.text}\n</diagram>\n\n${checkText}`,
    omitted: described.omitted,
  };
}

export async function generateArtefact(
  ctx: AppContext,
  me: Me,
  diagramId: string,
  kind: ArtefactKind,
) {
  const row = await loadDiagram(ctx.db, me.companyId, diagramId);
  const diagram = row.model;
  if (diagram.nodes.length === 0) {
    throw badRequest('The diagram is empty. Add some elements first.');
  }
  // Code is only derived from a design a person has approved, and only from the approved version.
  if (isCodeKind(kind) && row.status !== 'approved') {
    throw conflict(
      'Code can only be generated from an approved diagram. Get the diagram approved first.',
    );
  }
  const spec = SPECS[kind];
  const provider = await getProvider(ctx, me, `derive-${kind}`);
  const block = diagramBlock(diagram);
  const out = await generateStructured(provider, {
    schema: spec.schema,
    request: {
      system: spec.system,
      messages: [{ role: 'user', content: `Work from this diagram.\n\n${block.text}` }],
      maxTokens: isCodeKind(kind) ? 8000 : 6000,
      temperature: 0.1,
    },
  });
  const prepared = spec.prepare(out.data, diagram);
  const generatedAt = ctx.now();
  const markdown = spec.render(prepared.content, prepared.warnings, diagram, {
    diagramTitle: diagram.title,
    diagramVersion: row.version,
    diagramStatus: row.status,
    provider: provider.label,
    model: out.model,
    generatedAt,
    omitted: block.omitted,
  });
  const id = newId();
  const saved = await ctx.db.tx(async (q) => {
    await q.query(
      `INSERT INTO diagram_artefacts (id, diagram_id, company_id, kind, diagram_version, title, content, markdown, warnings, dropped_refs, provider, model, created_by, created_by_name, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        diagramId,
        me.companyId,
        kind,
        row.version,
        diagram.title,
        JSON.stringify(prepared.content),
        markdown,
        JSON.stringify(prepared.warnings),
        prepared.droppedRefs,
        provider.label,
        out.model,
        me.id,
        me.displayName,
        generatedAt,
      ],
    );
    await q.query(
      `DELETE FROM diagram_artefacts WHERE diagram_id = $1 AND kind = $2 AND id NOT IN (
         SELECT id FROM diagram_artefacts WHERE diagram_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT ${MAX_PER_KIND})`,
      [diagramId, kind],
    );
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'artefact.generate',
      targetType: 'diagram',
      targetId: diagramId,
      details: { artefactId: id, kind, diagramVersion: row.version, provider: provider.id },
    });
    return await q.one<ArtefactRow>('SELECT * FROM diagram_artefacts WHERE id = $1', [id]);
  });
  if (!saved) throw new Error('The draft was not saved');
  return toArtefactDto(saved, row.version);
}

export async function deleteArtefact(ctx: AppContext, me: Me, diagramId: string, id: string) {
  await loadDiagram(ctx.db, me.companyId, diagramId);
  await ctx.db.tx(async (q) => {
    const res = await q.query<{ id: string }>(
      'DELETE FROM diagram_artefacts WHERE id = $1 AND diagram_id = $2 AND company_id = $3 RETURNING id',
      [id, diagramId, me.companyId],
    );
    if (res.length === 0) throw notFound('Draft');
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'artefact.delete',
      targetType: 'diagram',
      targetId: diagramId,
      details: { artefactId: id },
    });
  });
}

/** The text and a safe file name for one generated file. */
export function artefactFile(row: ArtefactRow, index: number): { name: string; body: string } {
  if (!isCodeKind(row.kind)) throw badRequest('This draft has no separate files.');
  const file = (row.content as Code).files[index];
  if (!file) throw notFound('File');
  return { name: file.path.split('/').pop() ?? 'file.txt', body: file.content };
}
