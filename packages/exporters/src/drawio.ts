import type { Diagram } from '@bigpicture/diagram-model';
import {
  ImportError,
  assertImportSize,
  buildImported,
  type ImportResult,
  type RawEdge,
  type RawGroup,
  type RawNode,
} from './common.js';
import { NODE_H, NODE_W, computeGroupBoxes, shapeFor, type Shape } from './scene.js';
import { escapeXml } from './svg.js';

const STYLE_FOR: Record<Shape, string> = {
  rect: 'rounded=0;whiteSpace=wrap;',
  rounded: 'rounded=1;whiteSpace=wrap;',
  diamond: 'rhombus;whiteSpace=wrap;',
  pill: 'rounded=1;arcSize=50;whiteSpace=wrap;',
  cylinder: 'shape=cylinder3;whiteSpace=wrap;boundedLbl=1;',
  ellipse: 'ellipse;whiteSpace=wrap;',
};

const TYPE_FOR_STYLE: [RegExp, string][] = [
  [/(^|;)rhombus(;|$)|shape=rhombus/, 'decision'],
  [/shape=cylinder|shape=datastore/, 'database'],
  [/(^|;)ellipse(;|$)|shape=ellipse|shape=mxgraph\.bpmn\.event/, 'event'],
  [/arcSize=50/, 'terminator'],
  [/shape=(actor|umlActor)/, 'person'],
  [/(^|;)rounded=1(;|$)/, 'process'],
];

const num = (n: number): string => String(Math.round(n * 100) / 100);

/** Exports uncompressed draw.io (diagrams.net) XML. Positions, groups and shapes are preserved. */
export function toDrawio(d: Diagram): string {
  const groupBoxes = computeGroupBoxes(d);
  const groupOrigin = (id: string | undefined): { x: number; y: number } =>
    id ? (groupBoxes.get(id) ?? { x: 0, y: 0 }) : { x: 0, y: 0 };
  const cells: string[] = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];
  const cellId = (id: string): string => `bp-${id}`;

  const groupsInOrder = [...d.groups].sort(
    (a, b) => (groupBoxes.get(a.id)?.depth ?? 0) - (groupBoxes.get(b.id)?.depth ?? 0),
  );
  for (const g of groupsInOrder) {
    const box = groupBoxes.get(g.id) ?? { x: 0, y: 0, w: 160, h: 80 };
    const parent = g.parentId && groupBoxes.has(g.parentId) ? g.parentId : undefined;
    const o = groupOrigin(parent);
    cells.push(
      `<mxCell id="${escapeXml(cellId(g.id))}" value="${escapeXml(g.label)}" style="swimlane;startSize=24;dashed=1;fillColor=#f1f5f9;strokeColor=#94a3b8;fontStyle=1;" vertex="1" parent="${parent ? escapeXml(cellId(parent)) : '1'}">` +
        `<mxGeometry x="${num(box.x - o.x)}" y="${num(box.y - o.y)}" width="${num(box.w)}" height="${num(box.h)}" as="geometry"/></mxCell>`,
    );
  }
  for (const n of d.nodes) {
    const parent = n.groupId && groupBoxes.has(n.groupId) ? n.groupId : undefined;
    const o = groupOrigin(parent);
    const w = n.size?.width ?? NODE_W;
    const h = n.size?.height ?? NODE_H;
    const style = `${STYLE_FOR[shapeFor(n.type)]}bpType=${encodeURIComponent(n.type)};`;
    cells.push(
      `<mxCell id="${escapeXml(cellId(n.id))}" value="${escapeXml(n.label)}" style="${escapeXml(style)}" vertex="1" parent="${parent ? escapeXml(cellId(parent)) : '1'}">` +
        `<mxGeometry x="${num(n.position.x - o.x)}" y="${num(n.position.y - o.y)}" width="${num(w)}" height="${num(h)}" as="geometry"/></mxCell>`,
    );
  }
  for (const e of d.edges) {
    const style = `edgeStyle=orthogonalEdgeStyle;rounded=1;endArrow=${e.directed ? 'classic' : 'none'};html=0;`;
    cells.push(
      `<mxCell id="${escapeXml(cellId(e.id))}" value="${escapeXml(e.label ?? '')}" style="${style}" edge="1" parent="1" source="${escapeXml(cellId(e.source))}" target="${escapeXml(cellId(e.target))}">` +
        '<mxGeometry relative="1" as="geometry"/></mxCell>',
    );
  }
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<mxfile host="BigPicture"><diagram id="bigpicture" name="${escapeXml(d.title)}">` +
    '<mxGraphModel dx="1000" dy="800" grid="1" gridSize="10" page="0"><root>' +
    `${cells.join('\n')}</root></mxGraphModel></diagram></mxfile>\n`
  );
}

// ---------------------------------------------------------------- import

interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
export const decodeEntities = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e.startsWith('#x') || e.startsWith('#X')) {
      const code = parseInt(e.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    if (e.startsWith('#')) {
      const code = parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/**
 * A minimal XML reader: elements, attributes, text, comments and CDATA. Entity declarations
 * (DOCTYPE) are ignored rather than expanded, so entity-expansion attacks are not possible.
 */
export function parseXml(source: string): XmlElement {
  const root: XmlElement = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlElement[] = [root];
  const re =
    /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*(?:\[[\s\S]*?\])?[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let depth = 0;
  while ((m = re.exec(source))) {
    const top = stack[stack.length - 1] as XmlElement;
    if (m[1] !== undefined) {
      top.text += m[1];
    } else if (m[6] !== undefined) {
      top.text += decodeEntities(m[6]);
    } else if (m[3] !== undefined) {
      const closing = m[2] === '/';
      const name = m[3];
      if (closing) {
        if (stack.length > 1) stack.pop();
        depth = Math.max(0, depth - 1);
        continue;
      }
      const attrs: Record<string, string> = {};
      for (const a of (m[4] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        attrs[a[1] as string] = decodeEntities(a[2] ?? a[3] ?? '');
      }
      const el: XmlElement = { name, attrs, children: [], text: '' };
      top.children.push(el);
      if (m[5] === '/') continue;
      if (++depth > 64) throw new ImportError('The XML is nested too deeply');
      stack.push(el);
    }
  }
  return root;
}

const walk = (el: XmlElement, visit: (e: XmlElement) => void): void => {
  visit(el);
  for (const c of el.children) walk(c, visit);
};

/** draw.io labels are HTML only when the style says `html=1`; otherwise they are plain text. */
const plain = (value: string, style: string): string => {
  const text = /(?:^|;)html=1(?:;|$)/.test(style)
    ? decodeEntities(value.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, ' ').replace(/<[^>]*>/g, ''))
    : value;
  return text.replace(/\s+/g, ' ').trim();
};

/** Imports uncompressed draw.io XML (`.drawio` / `.xml`). */
export function fromDrawio(source: string): ImportResult {
  assertImportSize(source);
  let doc: XmlElement;
  try {
    doc = parseXml(source);
  } catch (err) {
    if (err instanceof ImportError) throw err;
    throw new ImportError('The file is not valid XML');
  }
  let model: XmlElement | undefined;
  let diagramName: string | undefined;
  let compressed = false;
  walk(doc, (e) => {
    if (e.name === 'diagram' && !model) {
      diagramName = e.attrs.name;
      const inner = e.children.find((c) => c.name === 'mxGraphModel');
      if (inner) model = inner;
      else if (e.text.trim()) compressed = true;
    }
    if (e.name === 'mxGraphModel' && !model) model = e;
  });
  if (!model) {
    throw new ImportError(
      compressed
        ? 'This draw.io file is compressed. In draw.io use File > Properties and untick "Compressed", then export again'
        : 'No draw.io diagram was found in this file',
    );
  }

  // `object` / `UserObject` wrap a cell and carry its label.
  const cells: { cell: XmlElement; label: string | undefined }[] = [];
  walk(model, (e) => {
    if (e.name === 'mxCell') cells.push({ cell: e, label: e.attrs.value });
    if (e.name === 'object' || e.name === 'UserObject') {
      const inner = e.children.find((c) => c.name === 'mxCell');
      if (inner)
        cells.push({
          cell: { ...inner, attrs: { ...inner.attrs, id: e.attrs.id ?? inner.attrs.id ?? '' } },
          label: e.attrs.label,
        });
    }
  });
  // A wrapped mxCell was visited twice (once on its own, without an id) - drop the id-less duplicates.
  const items = cells.filter((c) => c.cell.attrs.id);

  const warnings: string[] = [];
  interface Vertex {
    id: string;
    label: string;
    style: string;
    parent: string;
    box: { x: number; y: number; w: number; h: number };
  }
  const vertices = new Map<string, Vertex>();
  const edgeCells: {
    source?: string | undefined;
    target?: string | undefined;
    label: string;
    style: string;
  }[] = [];
  for (const { cell, label } of items) {
    const a = cell.attrs;
    const geo = cell.children.find((c) => c.name === 'mxGeometry');
    if (a.vertex === '1') {
      const g = geo?.attrs ?? {};
      vertices.set(a.id as string, {
        id: a.id as string,
        label: plain(label ?? '', a.style ?? ''),
        style: a.style ?? '',
        parent: a.parent ?? '1',
        box: {
          x: Number(g.x ?? 0) || 0,
          y: Number(g.y ?? 0) || 0,
          w: Number(g.width ?? NODE_W) || NODE_W,
          h: Number(g.height ?? NODE_H) || NODE_H,
        },
      });
    } else if (a.edge === '1') {
      edgeCells.push({
        source: a.source,
        target: a.target,
        label: plain(label ?? '', a.style ?? ''),
        style: a.style ?? '',
      });
    }
  }

  const isContainer = (v: Vertex): boolean =>
    /(^|;)(swimlane|container=1|group)(;|$)/.test(v.style) ||
    [...vertices.values()].some((c) => c.parent === v.id);
  const groupIds = new Set([...vertices.values()].filter(isContainer).map((v) => v.id));

  const absolute = (v: Vertex): { x: number; y: number } => {
    let x = v.box.x;
    let y = v.box.y;
    let cur = vertices.get(v.parent);
    let hops = 0;
    while (cur && hops++ < 32) {
      x += cur.box.x;
      y += cur.box.y;
      cur = vertices.get(cur.parent);
    }
    return { x, y };
  };

  const nodes: RawNode[] = [];
  const groups: RawGroup[] = [];
  for (const v of vertices.values()) {
    const parent = groupIds.has(v.parent) ? v.parent : undefined;
    if (groupIds.has(v.id)) {
      groups.push({ id: v.id, label: v.label || 'Group', parentId: parent });
      continue;
    }
    const explicit = /(?:^|;)bpType=([^;]*)/.exec(v.style)?.[1];
    let type: string;
    if (explicit) {
      try {
        type = decodeURIComponent(explicit).slice(0, 100) || 'default';
      } catch {
        type = 'default';
      }
    } else {
      type = TYPE_FOR_STYLE.find(([re]) => re.test(v.style))?.[1] ?? 'default';
    }
    nodes.push({
      id: v.id,
      label: v.label || v.id,
      type,
      groupId: parent,
      position: absolute(v),
      size: { width: Math.max(10, v.box.w), height: Math.max(10, v.box.h) },
    });
  }
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: RawEdge[] = [];
  let dangling = 0;
  for (const e of edgeCells) {
    if (!e.source || !e.target || !nodeIds.has(e.source) || !nodeIds.has(e.target)) {
      dangling++;
      continue;
    }
    edges.push({
      source: e.source,
      target: e.target,
      label: e.label || undefined,
      directed: !/endArrow=none/.test(e.style),
    });
  }
  if (dangling)
    warnings.push(`${dangling} connectors were not attached to two shapes and were skipped`);

  return buildImported({
    title: diagramName?.trim() || 'Imported draw.io diagram',
    kind: 'generic',
    nodes,
    edges,
    groups,
    warnings,
    layout: false,
  });
}
