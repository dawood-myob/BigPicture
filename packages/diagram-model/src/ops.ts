import {
  DiagramSchema,
  findIntegrityIssues,
  SCHEMA_VERSION,
  type Ambiguity,
  type Diagram,
  type DiagramEdge,
  type DiagramGroup,
  type DiagramKind,
  type DiagramNode,
} from './schema.js';

export type ParseResult = { ok: true; diagram: Diagram } | { ok: false; errors: string[] };

/** Validate unknown input (for example LLM output or a request body) against the canonical model. */
export function parseDiagram(input: unknown): ParseResult {
  const result = DiagramSchema.safeParse(input);
  if (result.success) return { ok: true, diagram: result.data as Diagram };
  return {
    ok: false,
    errors: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

export function emptyDiagram(title = 'Untitled diagram', kind: DiagramKind = 'generic'): Diagram {
  return {
    schemaVersion: SCHEMA_VERSION,
    kind,
    title,
    nodes: [],
    edges: [],
    groups: [],
    ambiguities: [],
  };
}

export function newId(prefix: string): string {
  return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

export function addNode(d: Diagram, partial: Partial<DiagramNode> & { label: string }): Diagram {
  const node: DiagramNode = {
    id: partial.id ?? newId('n'),
    label: partial.label,
    type: partial.type ?? 'default',
    position: partial.position ?? { x: 0, y: 0 },
    confidence: partial.confidence ?? 1,
    source: partial.source ?? 'user',
    ...(partial.description !== undefined ? { description: partial.description } : {}),
    ...(partial.size ? { size: partial.size } : {}),
    ...(partial.groupId ? { groupId: partial.groupId } : {}),
    ...(partial.properties ? { properties: partial.properties } : {}),
  };
  return { ...d, nodes: [...d.nodes, node] };
}

export function updateNode(
  d: Diagram,
  nodeId: string,
  patch: Partial<Omit<DiagramNode, 'id'>>,
): Diagram {
  return { ...d, nodes: d.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)) };
}

/** Removes the node and every edge attached to it. */
export function removeNode(d: Diagram, nodeId: string): Diagram {
  return {
    ...d,
    nodes: d.nodes.filter((n) => n.id !== nodeId),
    edges: d.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    ambiguities: d.ambiguities.filter((a) => !(a.targetType === 'node' && a.targetId === nodeId)),
  };
}

export function addEdge(
  d: Diagram,
  partial: Partial<DiagramEdge> & { source: string; target: string },
): Diagram {
  const edge: DiagramEdge = {
    id: partial.id ?? newId('e'),
    source: partial.source,
    target: partial.target,
    type: partial.type ?? 'default',
    directed: partial.directed ?? true,
    confidence: partial.confidence ?? 1,
    ...(partial.label !== undefined ? { label: partial.label } : {}),
  };
  return { ...d, edges: [...d.edges, edge] };
}

export function updateEdge(
  d: Diagram,
  edgeId: string,
  patch: Partial<Omit<DiagramEdge, 'id'>>,
): Diagram {
  return { ...d, edges: d.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)) };
}

export function removeEdge(d: Diagram, edgeId: string): Diagram {
  return {
    ...d,
    edges: d.edges.filter((e) => e.id !== edgeId),
    ambiguities: d.ambiguities.filter((a) => !(a.targetType === 'edge' && a.targetId === edgeId)),
  };
}

export function addGroup(d: Diagram, partial: Partial<DiagramGroup> & { label: string }): Diagram {
  const group: DiagramGroup = {
    id: partial.id ?? newId('g'),
    label: partial.label,
    type: partial.type ?? 'group',
    confidence: partial.confidence ?? 1,
    ...(partial.parentId ? { parentId: partial.parentId } : {}),
  };
  return { ...d, groups: [...d.groups, group] };
}

/** Groups the given nodes into a new group and returns the updated diagram plus the group id. */
export function groupNodes(
  d: Diagram,
  nodeIds: string[],
  label = 'Group',
): { diagram: Diagram; groupId: string } {
  const groupId = newId('g');
  const ids = new Set(nodeIds);
  const withGroup = addGroup(d, { id: groupId, label });
  return {
    groupId,
    diagram: {
      ...withGroup,
      nodes: withGroup.nodes.map((n) => {
        if (!ids.has(n.id)) return n;
        return { ...n, groupId };
      }),
    },
  };
}

/** Removes a group; its members and child groups move up to the removed group's parent. */
export function removeGroup(d: Diagram, groupId: string): Diagram {
  const removed = d.groups.find((g) => g.id === groupId);
  if (!removed) return d;
  const parentId = removed.parentId;
  const reparent = <T extends { groupId?: string | undefined }>(item: T): T => {
    if (item.groupId !== groupId) return item;
    const { groupId: _drop, ...rest } = item;
    return (parentId ? { ...rest, groupId: parentId } : rest) as T;
  };
  return {
    ...d,
    nodes: d.nodes.map(reparent),
    groups: d.groups
      .filter((g) => g.id !== groupId)
      .map((g) => {
        if (g.parentId !== groupId) return g;
        const { parentId: _drop, ...rest } = g;
        return (parentId ? { ...rest, parentId } : rest) as DiagramGroup;
      }),
  };
}

export function resolveAmbiguity(d: Diagram, ambiguityId: string, resolution: string): Diagram {
  return {
    ...d,
    ambiguities: d.ambiguities.map((a) =>
      a.id === ambiguityId ? { ...a, resolved: true, resolution } : a,
    ),
  };
}

export function unresolvedAmbiguities(d: Diagram): Ambiguity[] {
  return d.ambiguities.filter((a) => !a.resolved);
}

/**
 * Turns low-confidence nodes, edges and groups into ambiguities that the user must confirm.
 * Items that already have an open ambiguity are skipped.
 */
export function flagLowConfidence(d: Diagram, threshold = 0.7): Diagram {
  const covered = new Set(
    d.ambiguities
      .filter((a) => !a.resolved && a.targetId)
      .map((a) => `${a.targetType}:${a.targetId}`),
  );
  const extra: Ambiguity[] = [];
  const check = (type: 'node' | 'edge' | 'group', itemId: string, conf: number, label: string) => {
    if (conf >= threshold || covered.has(`${type}:${itemId}`)) return;
    extra.push({
      id: newId('a'),
      targetType: type,
      targetId: itemId,
      question: `Is ${type} "${label}" correct?`,
      reason: `Recognition confidence is ${Math.round(conf * 100)}%.`,
      suggestions: [],
      resolved: false,
    });
  };
  d.nodes.forEach((n) => check('node', n.id, n.confidence, n.label));
  d.edges.forEach((e) =>
    check('edge', e.id, e.confidence, e.label ?? `${e.source} to ${e.target}`),
  );
  d.groups.forEach((g) => check('group', g.id, g.confidence, g.label));
  return { ...d, ambiguities: [...d.ambiguities, ...extra] };
}

/**
 * Makes untrusted (for example AI generated) output structurally valid: drops duplicate ids,
 * dangling edges and bad group references instead of rejecting the whole diagram.
 */
export function repairDiagram(d: Diagram): Diagram {
  const seenNodes = new Set<string>();
  const nodes = d.nodes.filter((n) => !seenNodes.has(n.id) && seenNodes.add(n.id));
  const seenGroups = new Set<string>();
  let groups = d.groups.filter((g) => !seenGroups.has(g.id) && seenGroups.add(g.id));
  const groupIds = new Set(groups.map((g) => g.id));
  groups = groups.map((g) => {
    if (g.parentId && (!groupIds.has(g.parentId) || g.parentId === g.id)) {
      const { parentId: _drop, ...rest } = g;
      return rest as DiagramGroup;
    }
    return g;
  });
  // Break any remaining parent cycles by detaching the group that closes the loop.
  const parent = new Map(groups.map((g) => [g.id, g.parentId]));
  const cyclic = new Set<string>();
  for (const g of groups) {
    const seen = new Set<string>([g.id]);
    let cur = g.parentId;
    while (cur) {
      if (seen.has(cur)) {
        cyclic.add(g.id);
        break;
      }
      seen.add(cur);
      cur = parent.get(cur);
    }
  }
  groups = groups.map((g) => {
    if (!cyclic.has(g.id)) return g;
    const { parentId: _drop, ...rest } = g;
    return rest as DiagramGroup;
  });
  const fixedNodes = nodes.map((n) => {
    if (n.groupId && !groupIds.has(n.groupId)) {
      const { groupId: _drop, ...rest } = n;
      return rest as DiagramNode;
    }
    return n;
  });
  const seenEdges = new Set<string>();
  const edges = d.edges.filter(
    (e) =>
      seenNodes.has(e.source) &&
      seenNodes.has(e.target) &&
      !seenEdges.has(e.id) &&
      seenEdges.add(e.id),
  );
  return { ...d, nodes: fixedNodes, edges, groups };
}

/** Assigns positions in layers following edge direction. Used when a model has no usable coordinates. */
export function autoLayout(
  d: Diagram,
  opts: { dx?: number; dy?: number; direction?: 'TB' | 'LR' } = {},
): Diagram {
  const dx = opts.dx ?? 220;
  const dy = opts.dy ?? 120;
  const incoming = new Map<string, number>(d.nodes.map((n) => [n.id, 0]));
  const out = new Map<string, string[]>(d.nodes.map((n) => [n.id, []]));
  for (const e of d.edges) {
    if (e.source === e.target) continue;
    out.get(e.source)?.push(e.target);
    incoming.set(e.target, (incoming.get(e.target) ?? 0) + 1);
  }
  const layer = new Map<string, number>();
  const queue = d.nodes.filter((n) => (incoming.get(n.id) ?? 0) === 0).map((n) => n.id);
  queue.forEach((id) => layer.set(id, 0));
  const indegree = new Map(incoming);
  const order: string[] = [];
  while (queue.length) {
    const cur = queue.shift() as string;
    order.push(cur);
    for (const next of out.get(cur) ?? []) {
      layer.set(next, Math.max(layer.get(next) ?? 0, (layer.get(cur) ?? 0) + 1));
      indegree.set(next, (indegree.get(next) ?? 0) - 1);
      if ((indegree.get(next) ?? 0) === 0) queue.push(next);
    }
  }
  // Nodes left over are in cycles: place them after everything else.
  const maxLayer = Math.max(0, ...layer.values());
  for (const n of d.nodes) if (!layer.has(n.id)) layer.set(n.id, maxLayer + 1);

  const counters = new Map<number, number>();
  const horizontal = opts.direction === 'LR';
  return {
    ...d,
    nodes: d.nodes.map((n) => {
      const l = layer.get(n.id) ?? 0;
      const idx = counters.get(l) ?? 0;
      counters.set(l, idx + 1);
      return {
        ...n,
        position: horizontal ? { x: l * dx, y: idx * dy } : { x: idx * dx, y: l * dy },
      };
    }),
  };
}

export function hasUsablePositions(d: Diagram): boolean {
  if (d.nodes.length < 2) return true;
  const keys = new Set(
    d.nodes.map((n) => `${Math.round(n.position.x)}:${Math.round(n.position.y)}`),
  );
  return keys.size > 1;
}

export interface DiagramDiff {
  nodes: { added: string[]; removed: string[]; changed: string[] };
  edges: { added: string[]; removed: string[]; changed: string[] };
  groups: { added: string[]; removed: string[]; changed: string[] };
  titleChanged: boolean;
  kindChanged: boolean;
  isEmpty: boolean;
}

function diffList<T extends { id: string }>(a: T[], b: T[]) {
  const ma = new Map(a.map((x) => [x.id, JSON.stringify(x)]));
  const mb = new Map(b.map((x) => [x.id, JSON.stringify(x)]));
  const added = [...mb.keys()].filter((k) => !ma.has(k));
  const removed = [...ma.keys()].filter((k) => !mb.has(k));
  const changed = [...mb.keys()].filter((k) => ma.has(k) && ma.get(k) !== mb.get(k));
  return { added, removed, changed };
}

export function diffDiagrams(before: Diagram, after: Diagram): DiagramDiff {
  const nodes = diffList(before.nodes, after.nodes);
  const edges = diffList(before.edges, after.edges);
  const groups = diffList(before.groups, after.groups);
  const titleChanged = before.title !== after.title;
  const kindChanged = before.kind !== after.kind;
  const empty = (x: { added: string[]; removed: string[]; changed: string[] }) =>
    !x.added.length && !x.removed.length && !x.changed.length;
  return {
    nodes,
    edges,
    groups,
    titleChanged,
    kindChanged,
    isEmpty: empty(nodes) && empty(edges) && empty(groups) && !titleChanged && !kindChanged,
  };
}

export interface ChangeEntry {
  element: 'node' | 'edge' | 'group' | 'diagram';
  id: string;
  /** Label of the element (from the newer diagram, or the older one when removed). */
  label: string;
  change: 'added' | 'removed' | 'changed';
  /** For `changed`: which properties differ. */
  fields: string[];
}

const jsonEq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function changedFields(a: object, b: object): string[] {
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].filter((k) => !jsonEq(x[k], y[k])).sort();
}

/** A reader-friendly list of what differs between two versions of a diagram. */
export function describeChanges(before: Diagram, after: Diagram): ChangeEntry[] {
  const out: ChangeEntry[] = [];
  const lists = [
    ['node', before.nodes, after.nodes],
    ['edge', before.edges, after.edges],
    ['group', before.groups, after.groups],
  ] as const;
  for (const [element, a, b] of lists) {
    const ma = new Map<string, { id: string; label?: string | undefined }>(a.map((x) => [x.id, x]));
    const mb = new Map<string, { id: string; label?: string | undefined }>(b.map((x) => [x.id, x]));
    for (const [id, item] of mb) {
      const old = ma.get(id);
      if (!old) {
        out.push({ element, id, label: item.label ?? id, change: 'added', fields: [] });
      } else {
        const fields = changedFields(old, item);
        if (fields.length)
          out.push({ element, id, label: item.label ?? id, change: 'changed', fields });
      }
    }
    for (const [id, item] of ma) {
      if (!mb.has(id))
        out.push({ element, id, label: item.label ?? id, change: 'removed', fields: [] });
    }
  }
  for (const field of ['title', 'kind', 'description'] as const) {
    if (before[field] !== after[field]) {
      out.push({
        element: 'diagram',
        id: field,
        label: String(after[field] ?? ''),
        change: 'changed',
        fields: [field],
      });
    }
  }
  if (!jsonEq(before.ambiguities, after.ambiguities)) {
    out.push({
      element: 'diagram',
      id: 'ambiguities',
      label: 'Open questions',
      change: 'changed',
      fields: ['ambiguities'],
    });
  }
  return out;
}

export function diagramStats(d: Diagram) {
  return {
    nodes: d.nodes.length,
    edges: d.edges.length,
    groups: d.groups.length,
    openAmbiguities: unresolvedAmbiguities(d).length,
  };
}

/** Plain-text corpus used for full-text search. */
export function searchText(d: Diagram): string {
  const parts = [d.title, d.description ?? ''];
  for (const n of d.nodes)
    parts.push(n.label, n.description ?? '', ...Object.values(n.properties ?? {}));
  for (const e of d.edges) if (e.label) parts.push(e.label);
  for (const g of d.groups) parts.push(g.label);
  return parts.filter(Boolean).join('\n');
}

export { findIntegrityIssues };
