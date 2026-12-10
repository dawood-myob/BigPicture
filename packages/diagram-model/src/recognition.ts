import { z } from 'zod';
import { autoLayout, flagLowConfidence, newId, repairDiagram } from './ops.js';
import {
  DIAGRAM_KINDS,
  type Ambiguity,
  type Diagram,
  type DiagramEdge,
  type DiagramGroup,
  type DiagramNode,
} from './schema.js';

const conf = z.number().min(0).max(1).catch(0.5);
const label = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

/**
 * What a vision model is asked to return. It is deliberately simpler than the canonical model:
 * elements are referenced by short keys instead of ids and carry no coordinates, which models
 * place badly. `recognisedToDiagram` converts it to the canonical model.
 */
export const RecognisedDiagramSchema = z.object({
  kind: z.enum(DIAGRAM_KINDS).catch('generic'),
  title: label(300).default('Untitled diagram'),
  summary: label(2000).optional(),
  nodes: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        label: label(500),
        type: label(100).default('default'),
        description: label(2000).optional(),
        group: z.string().max(100).optional(),
        confidence: conf,
      }),
    )
    .max(500)
    .default([]),
  edges: z
    .array(
      z.object({
        from: z.string().min(1).max(100),
        to: z.string().min(1).max(100),
        label: label(500).optional(),
        directed: z.boolean().default(true),
        confidence: conf,
      }),
    )
    .max(1000)
    .default([]),
  groups: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        label: label(500),
        confidence: conf,
      }),
    )
    .max(100)
    .default([]),
  ambiguities: z
    .array(
      z.object({
        about: z.enum(['node', 'edge', 'group', 'diagram']).catch('diagram'),
        /** A node or group key, or "fromKey->toKey" for an edge. */
        ref: z.string().max(250).optional(),
        question: label(1000).pipe(z.string().min(1)),
        reason: label(1000).optional(),
        suggestions: z.array(label(500)).max(10).default([]),
      }),
    )
    .max(100)
    .default([]),
});
export type RecognisedDiagram = z.infer<typeof RecognisedDiagramSchema>;

export interface RecognitionOptions {
  /** Elements below this confidence become ambiguities for the user to confirm (default 0.7). */
  threshold?: number;
  direction?: 'TB' | 'LR';
}

/**
 * Converts raw recognition output into a valid canonical diagram: assigns ids and positions,
 * drops dangling references and turns low-confidence elements and model-reported doubts into
 * open ambiguities. Everything created here is marked `source: 'ai'`.
 */
export function recognisedToDiagram(
  rec: RecognisedDiagram,
  opts: RecognitionOptions = {},
): Diagram {
  const groupIds = new Map<string, string>();
  const groups: DiagramGroup[] = [];
  for (const g of rec.groups) {
    if (groupIds.has(g.key)) continue;
    const id = newId('g');
    groupIds.set(g.key, id);
    groups.push({ id, label: g.label, type: 'group', confidence: g.confidence });
  }

  const nodeIds = new Map<string, string>();
  const nodes: DiagramNode[] = [];
  for (const n of rec.nodes) {
    if (nodeIds.has(n.key)) continue;
    const id = newId('n');
    nodeIds.set(n.key, id);
    const groupId = n.group ? groupIds.get(n.group) : undefined;
    nodes.push({
      id,
      label: n.label,
      type: n.type || 'default',
      ...(n.description ? { description: n.description } : {}),
      ...(groupId ? { groupId } : {}),
      position: { x: 0, y: 0 },
      confidence: n.confidence,
      source: 'ai',
    });
  }

  const edges: DiagramEdge[] = [];
  const edgeIds = new Map<string, string>();
  for (const e of rec.edges) {
    const source = nodeIds.get(e.from);
    const target = nodeIds.get(e.to);
    if (!source || !target) continue;
    const id = newId('e');
    edgeIds.set(`${e.from}->${e.to}`, id);
    edges.push({
      id,
      source,
      target,
      ...(e.label ? { label: e.label } : {}),
      type: 'default',
      directed: e.directed,
      confidence: e.confidence,
    });
  }

  const ambiguities: Ambiguity[] = rec.ambiguities.map((a) => {
    const targetId =
      a.ref === undefined
        ? undefined
        : a.about === 'node'
          ? nodeIds.get(a.ref)
          : a.about === 'group'
            ? groupIds.get(a.ref)
            : a.about === 'edge'
              ? edgeIds.get(a.ref.replace(/\s*(->|→)\s*/, '->'))
              : undefined;
    // A reference that cannot be resolved becomes a diagram-level question instead of being lost.
    const resolvable = a.about === 'diagram' || targetId !== undefined;
    return {
      id: newId('a'),
      targetType: resolvable ? a.about : 'diagram',
      ...(resolvable && targetId ? { targetId } : {}),
      question: a.question,
      ...(a.reason ? { reason: a.reason } : {}),
      suggestions: a.suggestions,
      resolved: false,
    };
  });

  let diagram: Diagram = {
    schemaVersion: 1,
    kind: rec.kind,
    title: rec.title || 'Untitled diagram',
    ...(rec.summary ? { description: rec.summary } : {}),
    nodes,
    edges,
    groups,
    ambiguities,
  };
  diagram = repairDiagram(diagram);
  diagram = autoLayout(diagram, { direction: opts.direction ?? 'TB' });
  return flagLowConfidence(diagram, opts.threshold ?? 0.7);
}
