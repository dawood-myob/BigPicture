import { z } from 'zod';
import { analyseDiagram } from './describe.js';
import type { Diagram } from './schema.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const refs = z.array(z.string().max(100)).max(20).default([]);

/** `diagram` = directly visible in the diagram; `inferred` = the AI's own reasoning or guess. */
const basis = z.enum(['diagram', 'inferred']).default('inferred');
const severity = z.enum(['low', 'medium', 'high']).default('medium');

export const DocumentationSchema = z.object({
  executiveSummary: text(4000),
  functionalDescription: text(12000),
  assumptions: z
    .array(z.object({ text: text(1000), basis, refs }))
    .max(30)
    .default([]),
  risks: z
    .array(
      z.object({
        title: text(200),
        description: text(1500),
        severity,
        basis,
        refs,
      }),
    )
    .max(30)
    .default([]),
  recommendations: z
    .array(z.object({ title: text(200), description: text(1500), basis, refs }))
    .max(30)
    .default([]),
});
export type Documentation = z.infer<typeof DocumentationSchema>;

export interface DocumentationMeta {
  diagramVersion: number;
  provider: string;
  model: string;
  generatedAt: Date;
  /** Elements the prompt had to leave out because the diagram was too large. */
  omitted?: { nodes: number; edges: number };
}

/** Drops references to elements that do not exist, so generated text cannot point at invented parts. */
export function sanitizeDocumentation(
  doc: Documentation,
  d: Diagram,
): { doc: Documentation; droppedRefs: number } {
  const known = new Set<string>([
    ...d.nodes.map((n) => n.id),
    ...d.edges.map((e) => e.id),
    ...d.groups.map((g) => g.id),
  ]);
  let droppedRefs = 0;
  const fix = <T extends { refs: string[] }>(item: T): T => {
    const kept = item.refs.filter((r) => known.has(r));
    droppedRefs += item.refs.length - kept.length;
    return { ...item, refs: kept };
  };
  return {
    doc: {
      ...doc,
      assumptions: doc.assumptions.map(fix),
      risks: doc.risks.map(fix),
      recommendations: doc.recommendations.map(fix),
    },
    droppedRefs,
  };
}

/** Neutralises raw HTML and keeps the text on one line (for list items and headings). */
const inline = (value: string): string =>
  value.replace(/\s+/g, ' ').replace(/</g, '\\<').replace(/>/g, '\\>').trim();
/** Keeps paragraphs but neutralises raw HTML, and stops model text from creating top-level headings. */
const block = (value: string): string =>
  value
    .replace(/</g, '\\<')
    .replace(/>/g, '\\>')
    .replace(/^#{1,3}\s/gm, '#### ')
    .trim();

const BASIS_LABEL = {
  diagram: 'Shown in the diagram',
  inferred: 'Inferred, not confirmed',
} as const;
const SEVERITY_LABEL = { low: 'Low', medium: 'Medium', high: 'High' } as const;

function refNames(d: Diagram, ids: string[]): string {
  const names = new Map<string, string>([
    ...d.nodes.map((n) => [n.id, n.label || n.id] as const),
    ...d.groups.map((g) => [g.id, g.label || g.id] as const),
    ...d.edges.map((e) => [e.id, `connection ${e.id}`] as const),
  ]);
  return ids.map((id) => `“${inline(names.get(id) ?? id)}”`).join(', ');
}

/** Renders the documentation as Markdown with a provenance banner and clearly labelled inferences. */
export function renderDocumentation(
  doc: Documentation,
  d: Diagram,
  meta: DocumentationMeta,
): string {
  const out: string[] = [];
  const date = meta.generatedAt.toISOString().slice(0, 10);
  out.push(`# ${inline(d.title)}: documentation`, '');
  out.push(
    `> **AI-generated draft - review before use.** Derived from the diagram “${inline(d.title)}” ` +
      `(version ${meta.diagramVersion}, ${d.kind}, ${d.nodes.length} elements, ${d.edges.length} connections) ` +
      `by ${inline(meta.provider)} (${inline(meta.model)}) on ${date}. ` +
      `It describes what is drawn. Anything marked *Inferred* is the AI's reasoning or guess, not a fact from the diagram.`,
  );
  if (meta.omitted && meta.omitted.nodes + meta.omitted.edges > 0) {
    out.push(
      '>',
      `> **Incomplete input:** the diagram was too large, so ${meta.omitted.nodes} elements and ${meta.omitted.edges} connections were not sent to the AI.`,
    );
  }
  out.push('', '## Executive summary', '', block(doc.executiveSummary), '');
  out.push('## Functional description', '', block(doc.functionalDescription), '');

  out.push('## Assumptions', '');
  if (doc.assumptions.length === 0) out.push('_None were identified._');
  for (const a of doc.assumptions) {
    out.push(
      `- ${inline(a.text)} _(${BASIS_LABEL[a.basis]}${a.refs.length ? `; about ${refNames(d, a.refs)}` : ''})_`,
    );
  }
  out.push('', '## Risks', '');
  if (doc.risks.length === 0) out.push('_None were identified._');
  for (const r of doc.risks) {
    out.push(
      `- **${inline(r.title)}** (${SEVERITY_LABEL[r.severity]}): ${inline(r.description)} ` +
        `_(${BASIS_LABEL[r.basis]}${r.refs.length ? `; about ${refNames(d, r.refs)}` : ''})_`,
    );
  }
  out.push('', '## Recommendations', '');
  if (doc.recommendations.length === 0) out.push('_None were identified._');
  for (const r of doc.recommendations) {
    out.push(
      `- **${inline(r.title)}**: ${inline(r.description)} ` +
        `_(${BASIS_LABEL[r.basis]}${r.refs.length ? `; about ${refNames(d, r.refs)}` : ''})_`,
    );
  }

  const checks = analyseDiagram(d);
  out.push('', '## Checks computed from the diagram', '');
  out.push('_These were calculated directly from the diagram and do not involve the AI._', '');
  if (checks.length === 0) out.push('No structural issues were found.');
  for (const c of checks) out.push(`- ${inline(c.message)}`);

  out.push('', '## Sources', '');
  out.push(
    `- Diagram “${inline(d.title)}”, version ${meta.diagramVersion}.`,
    `- Generated by ${inline(meta.provider)} (${inline(meta.model)}) on ${date}.`,
    '- No other documents or data were used.',
    '',
  );
  return out.join('\n');
}
