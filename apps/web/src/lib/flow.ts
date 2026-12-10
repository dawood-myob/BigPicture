import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type { Diagram, DiagramGroup, DiagramNode } from '@bigpicture/diagram-model';

export const NODE_WIDTH = 170;
export const NODE_HEIGHT = 56;
export const GROUP_PADDING = 28;

export interface NodeData extends Record<string, unknown> {
  label: string;
  type: string;
  description?: string | undefined;
  confidence: number;
  ambiguous: boolean;
  fromAi: boolean;
}

export interface GroupData extends Record<string, unknown> {
  label: string;
}

export const LOW_CONFIDENCE = 0.7;

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const nodeBox = (n: DiagramNode): Box => ({
  x1: n.position.x,
  y1: n.position.y,
  x2: n.position.x + (n.size?.width ?? NODE_WIDTH),
  y2: n.position.y + (n.size?.height ?? NODE_HEIGHT),
});

/** Bounding boxes for groups, nested groups included, padded so parents enclose children. */
export function groupBoxes(d: Diagram): Map<string, Box> {
  const boxes = new Map<string, Box>();
  const children = new Map<string, DiagramGroup[]>();
  for (const g of d.groups) {
    if (g.parentId) children.set(g.parentId, [...(children.get(g.parentId) ?? []), g]);
  }
  const compute = (g: DiagramGroup, depth: number): Box | null => {
    if (depth > 20) return null;
    const parts: Box[] = d.nodes.filter((n) => n.groupId === g.id).map(nodeBox);
    for (const child of children.get(g.id) ?? []) {
      const b = compute(child, depth + 1);
      if (b) parts.push(b);
    }
    if (parts.length === 0) return null;
    const box = {
      x1: Math.min(...parts.map((p) => p.x1)) - GROUP_PADDING,
      y1: Math.min(...parts.map((p) => p.y1)) - GROUP_PADDING - 14,
      x2: Math.max(...parts.map((p) => p.x2)) + GROUP_PADDING,
      y2: Math.max(...parts.map((p) => p.y2)) + GROUP_PADDING,
    };
    boxes.set(g.id, box);
    return box;
  };
  for (const g of d.groups) if (!boxes.has(g.id)) compute(g, 0);
  return boxes;
}

export interface FlowSelection {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

export function diagramToFlow(
  d: Diagram,
  selection: FlowSelection,
): { nodes: Node[]; edges: Edge[] } {
  const ambiguousNodes = new Set(
    d.ambiguities
      .filter((a) => !a.resolved && a.targetType === 'node' && a.targetId)
      .map((a) => a.targetId as string),
  );
  const ambiguousEdges = new Set(
    d.ambiguities
      .filter((a) => !a.resolved && a.targetType === 'edge' && a.targetId)
      .map((a) => a.targetId as string),
  );
  const boxes = groupBoxes(d);
  const labels = new Map(d.nodes.map((n) => [n.id, n.label]));
  const groupNodes: Node[] = d.groups.flatMap((g) => {
    const box = boxes.get(g.id);
    if (!box) return [];
    return [
      {
        id: `group:${g.id}`,
        type: 'group',
        position: { x: box.x1, y: box.y1 },
        data: { label: g.label } satisfies GroupData,
        style: { width: box.x2 - box.x1, height: box.y2 - box.y1 },
        draggable: false,
        selectable: true,
        deletable: false,
        focusable: false,
        zIndex: -1,
        selected: false,
        ariaLabel: `Group ${g.label}`,
      } satisfies Node,
    ];
  });

  const nodes: Node[] = d.nodes.map((n) => ({
    id: n.id,
    type: 'diagram',
    position: n.position,
    data: {
      label: n.label,
      type: n.type,
      description: n.description,
      confidence: n.confidence,
      ambiguous: ambiguousNodes.has(n.id) || n.confidence < LOW_CONFIDENCE,
      fromAi: n.source === 'ai',
    } satisfies NodeData,
    selected: selection.nodes.has(n.id),
    ariaLabel: `${n.type} ${n.label}`,
  }));

  const edges: Edge[] = d.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    ...(e.label ? { label: e.label } : {}),
    ...(e.directed ? { markerEnd: { type: MarkerType.ArrowClosed } } : {}),
    selected: selection.edges.has(e.id),
    animated: ambiguousEdges.has(e.id) || e.confidence < LOW_CONFIDENCE,
    ariaLabel: `Connection from ${labels.get(e.source) ?? e.source} to ${labels.get(e.target) ?? e.target}${e.label ? `: ${e.label}` : ''}`,
  }));

  return { nodes: [...groupNodes, ...nodes], edges };
}
