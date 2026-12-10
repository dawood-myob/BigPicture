import { analyseDiagram, type Diagram } from '@bigpicture/diagram-model';
import { toMermaid } from './mermaid.js';

const cell = (s: string | undefined): string =>
  (s ?? '')
    .replace(/\|/g, '\\|')
    .replace(/[<>]/g, (c) => (c === '<' ? '‹' : '›'))
    .replace(/\s+/g, ' ')
    .trim();

/** A readable Markdown summary of a diagram, with the flowchart embedded as a Mermaid block. */
export function toMarkdown(d: Diagram): string {
  const name = (id: string): string => d.nodes.find((n) => n.id === id)?.label || id;
  const out: string[] = [`# ${cell(d.title)}`, ''];
  if (d.description) out.push(cell(d.description), '');
  out.push(
    `_Diagram type: ${d.kind}. ${d.nodes.length} elements, ${d.edges.length} connections._`,
    '',
  );

  out.push('## Diagram', '', '```mermaid', toMermaid(d).trimEnd(), '```', '');

  if (d.nodes.length) {
    out.push('## Elements', '', '| Element | Type | Group | Notes |', '| --- | --- | --- | --- |');
    for (const n of d.nodes) {
      const group = d.groups.find((g) => g.id === n.groupId)?.label;
      out.push(
        `| ${cell(n.label || n.id)} | ${cell(n.type)} | ${cell(group)} | ${cell(n.description)} |`,
      );
    }
    out.push('');
  }
  if (d.edges.length) {
    out.push('## Connections', '');
    for (const e of d.edges) {
      out.push(
        `- ${cell(name(e.source))} ${e.directed ? '→' : '—'} ${cell(name(e.target))}${e.label ? ` (${cell(e.label)})` : ''}`,
      );
    }
    out.push('');
  }
  if (d.groups.length) {
    out.push('## Groups', '');
    for (const g of d.groups) {
      const members = d.nodes.filter((n) => n.groupId === g.id).map((n) => cell(n.label || n.id));
      out.push(`- **${cell(g.label)}**: ${members.length ? members.join(', ') : '_empty_'}`);
    }
    out.push('');
  }
  const questions = d.ambiguities.filter((a) => !a.resolved);
  if (questions.length) {
    out.push('## Open questions', '');
    for (const a of questions) out.push(`- ${cell(a.question)}`);
    out.push('');
  }
  const observations = analyseDiagram(d);
  if (observations.length) {
    out.push('## Checks computed from the diagram', '');
    for (const o of observations) out.push(`- ${cell(o.message)}`);
    out.push('');
  }
  out.push('---', '_Exported from BigPicture._', '');
  return out.join('\n');
}
