import type { Diagram } from './schema.js';

const clean = (text: string, max = 300): string => {
  const flat = text.replace(/\s+/g, ' ').replace(/</g, '‹').replace(/>/g, '›').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export interface Description {
  text: string;
  /** True when elements had to be left out to respect `maxChars`. */
  truncated: boolean;
  omitted: { nodes: number; edges: number };
}

/**
 * Serialises a diagram as compact text for an LLM prompt. Every element keeps its id so the model
 * can refer to it. Angle brackets are neutralised so labels cannot close the prompt's data block.
 */
export function describeDiagram(d: Diagram, opts: { maxChars?: number } = {}): Description {
  const maxChars = opts.maxChars ?? 60_000;
  const nodeLabel = new Map(d.nodes.map((n) => [n.id, n.label]));
  const lines: string[] = [`Title: ${clean(d.title)}`, `Kind: ${d.kind}`];
  if (d.description) lines.push(`Description: ${clean(d.description, 1000)}`);

  if (d.groups.length > 0) {
    lines.push('', 'Groups:');
    for (const g of d.groups) {
      lines.push(
        `- [${g.id}] "${clean(g.label)}" (${clean(g.type, 50)})${g.parentId ? ` inside [${g.parentId}]` : ''}`,
      );
    }
  }

  const nodeLines = d.nodes.map((n) => {
    const parts = [`- [${n.id}] "${clean(n.label)}" (${clean(n.type, 50)})`];
    if (n.groupId) parts.push(`in group [${n.groupId}]`);
    if (n.confidence < 1) parts.push(`confidence ${n.confidence.toFixed(2)}`);
    if (n.description) parts.push(`note: ${clean(n.description, 400)}`);
    if (n.properties) {
      const props = Object.entries(n.properties)
        .slice(0, 10)
        .map(([k, v]) => `${clean(k, 40)}=${clean(v, 100)}`);
      if (props.length > 0) parts.push(`properties: ${props.join(', ')}`);
    }
    return parts.join(' ');
  });
  const edgeLines = d.edges.map((e) => {
    const from = `[${e.source}] "${clean(nodeLabel.get(e.source) ?? '?', 80)}"`;
    const to = `[${e.target}] "${clean(nodeLabel.get(e.target) ?? '?', 80)}"`;
    const label = e.label ? ` labelled "${clean(e.label, 120)}"` : '';
    return `- [${e.id}] ${from} ${e.directed ? '->' : '--'} ${to}${label}`;
  });
  const ambiguityLines = d.ambiguities
    .filter((a) => !a.resolved)
    .map(
      (a) => `- [${a.id}] ${clean(a.question, 300)}${a.targetId ? ` (about [${a.targetId}])` : ''}`,
    );

  let used = lines.join('\n').length;
  const take = (list: string[], reserve: number): { kept: string[]; omitted: number } => {
    const kept: string[] = [];
    for (const line of list) {
      if (used + line.length + 1 > maxChars - reserve) break;
      kept.push(line);
      used += line.length + 1;
    }
    return { kept, omitted: list.length - kept.length };
  };

  const reserveForEdges = Math.min(maxChars / 3, edgeLines.join('\n').length);
  const nodes = take(nodeLines, reserveForEdges + 500);
  const edges = take(edgeLines, 500);
  const questions = take(ambiguityLines, 0);

  lines.push('', `Nodes (${d.nodes.length}):`, ...nodes.kept);
  if (nodes.omitted > 0)
    lines.push(`- (${nodes.omitted} more nodes omitted to fit the size limit)`);
  lines.push('', `Connections (${d.edges.length}):`, ...edges.kept);
  if (edges.omitted > 0)
    lines.push(`- (${edges.omitted} more connections omitted to fit the size limit)`);
  if (questions.kept.length > 0) {
    lines.push('', 'Unconfirmed items (open questions about the diagram):', ...questions.kept);
  }
  return {
    text: lines.join('\n'),
    truncated: nodes.omitted + edges.omitted > 0,
    omitted: { nodes: nodes.omitted, edges: edges.omitted },
  };
}

export interface Observation {
  code:
    | 'isolated_node'
    | 'no_incoming'
    | 'no_outgoing'
    | 'duplicate_label'
    | 'empty_label'
    | 'unlabelled_decision_branch'
    | 'low_confidence'
    | 'open_question'
    | 'empty_diagram';
  message: string;
  /** Ids of the elements the observation is about. */
  refs: string[];
}

const START_END = /^(start|end|begin|finish|stop|terminator|event|actor|person|user|external)/i;
const isDecision = (type: string) => /decision|gateway|choice|condition/i.test(type);

/**
 * Facts that can be computed from the diagram without an AI. They are used as grounding for
 * generated text and shown to users as checks, never as opinions.
 */
export function analyseDiagram(d: Diagram): Observation[] {
  const out: Observation[] = [];
  if (d.nodes.length === 0) {
    return [{ code: 'empty_diagram', message: 'The diagram has no elements.', refs: [] }];
  }
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  for (const e of d.edges) {
    outgoing.set(e.source, (outgoing.get(e.source) ?? 0) + 1);
    incoming.set(e.target, (incoming.get(e.target) ?? 0) + 1);
  }
  const flowLike = ['flowchart', 'bpmn', 'swimlane', 'decisiontree', 'dataflow'].includes(d.kind);

  for (const n of d.nodes) {
    const label = n.label.trim() || n.id;
    const inn = incoming.get(n.id) ?? 0;
    const outt = outgoing.get(n.id) ?? 0;
    if (!n.label.trim()) {
      out.push({
        code: 'empty_label',
        message: `An element has no label (${n.id}).`,
        refs: [n.id],
      });
    }
    if (d.nodes.length > 1 && inn + outt === 0) {
      out.push({
        code: 'isolated_node',
        message: `"${label}" is not connected to anything.`,
        refs: [n.id],
      });
    } else if (flowLike && !START_END.test(`${n.type} ${label}`)) {
      if (inn === 0 && outt > 0) {
        out.push({
          code: 'no_incoming',
          message: `"${label}" has nothing leading into it, so nothing says how it is reached.`,
          refs: [n.id],
        });
      }
      if (outt === 0 && inn > 0) {
        out.push({
          code: 'no_outgoing',
          message: `"${label}" has nothing leading out of it, so it is a dead end unless it is a final step.`,
          refs: [n.id],
        });
      }
    }
    if (isDecision(n.type)) {
      const unlabelled = d.edges.filter((e) => e.source === n.id && !e.label?.trim());
      if (unlabelled.length > 0 && (outgoing.get(n.id) ?? 0) > 1) {
        out.push({
          code: 'unlabelled_decision_branch',
          message: `Branches leaving the decision "${label}" are not labelled.`,
          refs: [n.id, ...unlabelled.map((e) => e.id)],
        });
      }
    }
    if (n.confidence < 0.6) {
      out.push({
        code: 'low_confidence',
        message: `"${label}" was read with low confidence (${n.confidence.toFixed(2)}).`,
        refs: [n.id],
      });
    }
  }

  const byLabel = new Map<string, string[]>();
  for (const n of d.nodes) {
    const key = n.label.trim().toLowerCase();
    if (key) byLabel.set(key, [...(byLabel.get(key) ?? []), n.id]);
  }
  for (const [label, ids] of byLabel) {
    if (ids.length > 1) {
      out.push({
        code: 'duplicate_label',
        message: `${ids.length} elements share the label "${label}".`,
        refs: ids,
      });
    }
  }
  for (const a of d.ambiguities.filter((x) => !x.resolved)) {
    out.push({
      code: 'open_question',
      message: `Unconfirmed: ${a.question}`,
      refs: a.targetId ? [a.targetId] : [],
    });
  }
  return out;
}
