import {
  removeEdge,
  removeGroup,
  removeNode,
  resolveAmbiguity,
  unresolvedAmbiguities,
  updateEdge,
  updateNode,
  type Ambiguity,
  type Diagram,
} from '@bigpicture/diagram-model';

export type ReviewAction =
  | { type: 'confirm' }
  /** Replaces the label of the flagged element, then marks the question as answered. */
  | { type: 'relabel'; label: string }
  | { type: 'remove' };

/** Human readable name of what an ambiguity points at (for headings and screen readers). */
export function describeTarget(d: Diagram, a: Ambiguity): string {
  if (!a.targetId) return 'Whole diagram';
  if (a.targetType === 'node') {
    const n = d.nodes.find((x) => x.id === a.targetId);
    return n ? `Node “${n.label}”` : 'Node';
  }
  if (a.targetType === 'edge') {
    const e = d.edges.find((x) => x.id === a.targetId);
    if (!e) return 'Connection';
    const from = d.nodes.find((x) => x.id === e.source)?.label ?? '?';
    const to = d.nodes.find((x) => x.id === e.target)?.label ?? '?';
    return `Connection “${from}” → “${to}”`;
  }
  const g = d.groups.find((x) => x.id === a.targetId);
  return g ? `Group “${g.label}”` : 'Group';
}

/** Applies one decision to one ambiguity and returns the updated diagram. */
export function applyReviewAction(d: Diagram, ambiguityId: string, action: ReviewAction): Diagram {
  const a = d.ambiguities.find((x) => x.id === ambiguityId);
  if (!a) return d;
  const target = a.targetId;

  if (action.type === 'confirm') return resolveAmbiguity(d, ambiguityId, 'Confirmed as drawn');

  if (action.type === 'relabel') {
    const label = action.label.trim();
    if (!label || !target) return d;
    let next = d;
    if (a.targetType === 'node') next = updateNode(next, target, { label, confidence: 1 });
    else if (a.targetType === 'edge') next = updateEdge(next, target, { label, confidence: 1 });
    else if (a.targetType === 'group') {
      next = {
        ...next,
        groups: next.groups.map((g) => (g.id === target ? { ...g, label, confidence: 1 } : g)),
      };
    } else return d;
    return resolveAmbiguity(next, ambiguityId, `Corrected to “${label}”`);
  }

  // remove
  if (!target) return d;
  if (a.targetType === 'node') return removeNode(d, target);
  if (a.targetType === 'edge') return removeEdge(d, target);
  if (a.targetType === 'group') {
    const next = removeGroup(d, target);
    return {
      ...next,
      ambiguities: next.ambiguities.filter(
        (x) => !(x.targetType === 'group' && x.targetId === target),
      ),
    };
  }
  return d;
}

export const remainingCount = (d: Diagram): number => unresolvedAmbiguities(d).length;
export const canCreateDiagram = (d: Diagram): boolean => remainingCount(d) === 0;

/** The element to highlight on the canvas for an ambiguity. */
export function highlightFor(a: Ambiguity | undefined): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  if (a?.targetId && a.targetType === 'node') nodes.add(a.targetId);
  if (a?.targetId && a.targetType === 'edge') edges.add(a.targetId);
  return { nodes, edges };
}
