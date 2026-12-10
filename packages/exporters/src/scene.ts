import type { Diagram, DiagramNode } from '@bigpicture/diagram-model';

export const NODE_W = 170;
export const NODE_H = 56;
export const GROUP_PAD = 28;
export const GROUP_HEADER = 24;
const MARGIN = 24;

export type Shape = 'rect' | 'rounded' | 'diamond' | 'pill' | 'cylinder' | 'ellipse';

export interface Point {
  x: number;
  y: number;
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface SceneNode extends Box {
  id: string;
  shape: Shape;
  lines: string[];
  uncertain: boolean;
}
export interface SceneGroup extends Box {
  id: string;
  label: string;
  depth: number;
}
export interface SceneEdge {
  id: string;
  points: Point[];
  label?: string;
  labelAt: Point;
  directed: boolean;
}
export interface Scene {
  width: number;
  height: number;
  title: string;
  groups: SceneGroup[];
  nodes: SceneNode[];
  edges: SceneEdge[];
}

const DECISION = /decision|gateway|choice|condition/i;
const TERMINAL = /^(start|end|begin|finish|stop|terminator|terminal)$/i;
const DATABASE = /database|datastore|data store|storage|db|cache/i;
const EVENT = /event|trigger|timer/i;

/** Visual shape for a free-form node type. */
export function shapeFor(type: string): Shape {
  const t = type.trim();
  if (DECISION.test(t)) return 'diamond';
  if (TERMINAL.test(t)) return 'pill';
  if (DATABASE.test(t)) return 'cylinder';
  if (EVENT.test(t)) return 'ellipse';
  if (/process|task|service|step|action|activity/i.test(t)) return 'rounded';
  return 'rect';
}

export function wrapLabel(text: string, maxChars = 22, maxLines = 3): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const w = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
    if (line && line.length + 1 + w.length > maxChars) {
      lines.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${(kept[maxLines - 1] ?? '').replace(/…$/, '').slice(0, maxChars - 1)}…`;
    return kept;
  }
  return lines;
}

const nodeBox = (n: DiagramNode): Box => ({
  x: n.position.x,
  y: n.position.y,
  w: n.size?.width ?? NODE_W,
  h: n.size?.height ?? NODE_H,
});

/** Group rectangles that enclose their nodes and child groups. Keyed by group id. */
export function computeGroupBoxes(d: Diagram): Map<string, Box & { depth: number }> {
  const children = new Map<string, string[]>();
  for (const g of d.groups) {
    if (g.parentId) children.set(g.parentId, [...(children.get(g.parentId) ?? []), g.id]);
  }
  const result = new Map<string, Box & { depth: number }>();
  const visiting = new Set<string>();
  const compute = (id: string, depth: number): Box | null => {
    const done = result.get(id);
    if (done) return done;
    if (visiting.has(id)) return null;
    visiting.add(id);
    const boxes: Box[] = d.nodes.filter((n) => n.groupId === id).map(nodeBox);
    for (const child of children.get(id) ?? []) {
      const b = compute(child, depth + 1);
      if (b) boxes.push(b);
    }
    visiting.delete(id);
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.w));
    const maxY = Math.max(...boxes.map((b) => b.y + b.h));
    const box =
      boxes.length === 0
        ? { x: 0, y: 0, w: 160, h: 80 }
        : {
            x: minX - GROUP_PAD,
            y: minY - GROUP_PAD - GROUP_HEADER,
            w: maxX - minX + GROUP_PAD * 2,
            h: maxY - minY + GROUP_PAD * 2 + GROUP_HEADER,
          };
    result.set(id, { ...box, depth });
    return box;
  };
  for (const g of d.groups) compute(g.id, 0);
  // Depth is distance from the root so nested groups draw on top of their parents.
  const parent = new Map(d.groups.map((g) => [g.id, g.parentId]));
  for (const [id, box] of result) {
    let depth = 0;
    let cur = parent.get(id);
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      depth++;
      cur = parent.get(cur);
    }
    box.depth = depth;
  }
  return result;
}

/** Point where the line from the centre of `box` towards `to` leaves the box. */
function anchor(box: Box, to: Point): Point {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = to.x - cx;
  const dy = to.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const scale = Math.min(
    dx === 0 ? Infinity : box.w / 2 / Math.abs(dx),
    dy === 0 ? Infinity : box.h / 2 / Math.abs(dy),
  );
  return { x: cx + dx * scale, y: cy + dy * scale };
}

/** Turns the diagram into positioned shapes, shared by the SVG, PNG and PDF exporters. */
export function buildScene(d: Diagram): Scene {
  const boxes = computeGroupBoxes(d);
  const nodes: SceneNode[] = d.nodes.map((n) => ({
    id: n.id,
    ...nodeBox(n),
    shape: shapeFor(n.type),
    lines: wrapLabel(n.label || n.id),
    uncertain: n.confidence < 0.7,
  }));
  const groups: SceneGroup[] = d.groups
    .map((g) => ({
      id: g.id,
      label: g.label,
      ...(boxes.get(g.id) ?? { x: 0, y: 0, w: 160, h: 80, depth: 0 }),
    }))
    .sort((a, b) => a.depth - b.depth);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges: SceneEdge[] = [];
  for (const e of d.edges) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b) continue;
    let points: Point[];
    if (a === b) {
      const x = a.x + a.w;
      points = [
        { x: x - 20, y: a.y },
        { x: x - 20, y: a.y - 30 },
        { x: x + 30, y: a.y - 30 },
        { x: x + 30, y: a.y + a.h / 2 },
        { x, y: a.y + a.h / 2 },
      ];
    } else {
      const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
      const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      points = [anchor(a, cb), anchor(b, ca)];
    }
    const mid = points[Math.floor((points.length - 1) / 2)] as Point;
    const next = points[Math.floor((points.length - 1) / 2) + 1] as Point;
    edges.push({
      id: e.id,
      points,
      ...(e.label?.trim() ? { label: e.label.trim() } : {}),
      labelAt: { x: (mid.x + next.x) / 2, y: (mid.y + next.y) / 2 },
      directed: e.directed,
    });
  }

  const xs = [
    ...nodes.flatMap((n) => [n.x, n.x + n.w]),
    ...groups.flatMap((g) => [g.x, g.x + g.w]),
    ...edges.flatMap((e) => e.points.map((p) => p.x)),
  ];
  const ys = [
    ...nodes.flatMap((n) => [n.y, n.y + n.h]),
    ...groups.flatMap((g) => [g.y, g.y + g.h]),
    ...edges.flatMap((e) => e.points.map((p) => p.y)),
  ];
  const minX = xs.length ? Math.min(...xs) : 0;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxX = xs.length ? Math.max(...xs) : 200;
  const maxY = ys.length ? Math.max(...ys) : 100;
  const ox = MARGIN - minX;
  const oy = MARGIN - minY;
  const move = <T extends Box>(b: T): T => ({ ...b, x: b.x + ox, y: b.y + oy });
  const shift = (p: Point): Point => ({ x: p.x + ox, y: p.y + oy });
  return {
    title: d.title,
    width: Math.ceil(maxX - minX + MARGIN * 2),
    height: Math.ceil(maxY - minY + MARGIN * 2),
    groups: groups.map(move),
    nodes: nodes.map(move),
    edges: edges.map((e) => ({ ...e, points: e.points.map(shift), labelAt: shift(e.labelAt) })),
  };
}
