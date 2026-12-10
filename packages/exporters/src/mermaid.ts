import type { Diagram } from '@bigpicture/diagram-model';
import {
  ImportError,
  assertImportSize,
  buildImported,
  meaningfulLines,
  safeIds,
  type ImportResult,
  type RawEdge,
  type RawGroup,
  type RawNode,
} from './common.js';
import { shapeFor, type Shape } from './scene.js';

const RESERVED = new Set([
  'end',
  'graph',
  'flowchart',
  'subgraph',
  'style',
  'class',
  'click',
  'default',
  'direction',
  'linkstyle',
  'classdef',
]);

const label = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .replace(/"/g, '#quot;')
    .replace(/</g, '#lt;')
    .replace(/>/g, '#gt;')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F]/g, '')
    .trim() || ' ';
const unlabel = (s: string): string =>
  s
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/#quot;/g, '"')
    .replace(/#lt;/g, '<')
    .replace(/#gt;/g, '>')
    .trim();

const WRAP: Record<Shape, [string, string]> = {
  rect: ['[', ']'],
  rounded: ['(', ')'],
  diamond: ['{', '}'],
  pill: ['([', '])'],
  cylinder: ['[(', ')]'],
  ellipse: ['((', '))'],
};

/** Exports a flowchart. Mermaid lays the diagram out itself, so coordinates are not included. */
export function toMermaid(d: Diagram, opts: { direction?: 'TD' | 'LR' } = {}): string {
  const ids = safeIds([...d.nodes.map((n) => n.id), ...d.groups.map((g) => g.id)], RESERVED);
  const out: string[] = [`flowchart ${opts.direction ?? 'TD'}`];
  const emitNode = (n: Diagram['nodes'][number], indent: string) => {
    const [open, close] = WRAP[shapeFor(n.type)];
    out.push(`${indent}${ids.get(n.id)}${open}"${label(n.label || n.id)}"${close}`);
  };
  const emitGroup = (groupId: string, indent: string, seen: Set<string>) => {
    if (seen.has(groupId)) return;
    seen.add(groupId);
    const g = d.groups.find((x) => x.id === groupId);
    if (!g) return;
    out.push(`${indent}subgraph ${ids.get(g.id)}["${label(g.label)}"]`);
    for (const n of d.nodes.filter((x) => x.groupId === g.id)) emitNode(n, `${indent}  `);
    for (const child of d.groups.filter((x) => x.parentId === g.id))
      emitGroup(child.id, `${indent}  `, seen);
    out.push(`${indent}end`);
  };
  const seen = new Set<string>();
  for (const n of d.nodes.filter((x) => !x.groupId)) emitNode(n, '  ');
  for (const g of d.groups.filter((x) => !x.parentId)) emitGroup(g.id, '  ', seen);
  for (const g of d.groups) emitGroup(g.id, '  ', seen);
  for (const e of d.edges) {
    const arrow = e.directed ? '-->' : '---';
    const text = e.label?.trim() ? `|"${label(e.label)}"|` : '';
    out.push(`  ${ids.get(e.source)} ${arrow}${text} ${ids.get(e.target)}`);
  }
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------- import

const NODE_SHAPES: { re: RegExp; type: string }[] = [
  { re: /^\(\[(.*)\]\)$/s, type: 'terminator' },
  { re: /^\[\((.*)\)\]$/s, type: 'database' },
  { re: /^\(\((.*)\)\)$/s, type: 'event' },
  { re: /^\{\{(.*)\}\}$/s, type: 'decision' },
  { re: /^\{(.*)\}$/s, type: 'decision' },
  { re: /^\[\[(.*)\]\]$/s, type: 'process' },
  { re: /^\[(.*)\]$/s, type: 'default' },
  { re: /^\((.*)\)$/s, type: 'process' },
  { re: /^>(.*)\]$/s, type: 'default' },
];

function parseShape(text: string): { label: string; type: string } | null {
  for (const { re, type } of NODE_SHAPES) {
    const m = re.exec(text);
    if (m) {
      const inner = (m[1] ?? '').trim();
      const unquoted = /^"(.*)"$/s.exec(inner)?.[1] ?? inner;
      return { label: unlabel(unquoted), type };
    }
  }
  return null;
}

// A node reference: id, optionally followed by a shape such as ["text"] or {text}.
const NODE_REF =
  /^([A-Za-z_][\w-]*)\s*((?:\(\[|\[\(|\(\(|\{\{|\[\[|[[({>])(?:"[^"]*"|[^"])*?(?:\]\)|\)\]|\)\)|\}\}|\]\]|[\])}]))?/;
const LINK =
  /^\s*(<?(?:-->|---|-\.->|-\.-|==>|===|--[xo]|<-->)|--\s+[^>-][^>]*?\s+-->|--\s+[^>-][^>]*?\s+---|-\.\s+[^>]*?\s+\.->|==\s+[^>]*?\s+==>)\s*(?:\|((?:"[^"]*"|[^|])*)\|)?\s*/;

function splitStatements(line: string): string[] {
  return line
    .split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Imports a Mermaid `flowchart` / `graph`. Other Mermaid diagram types are not supported. */
export function fromMermaid(text: string): ImportResult {
  assertImportSize(text);
  const lines = meaningfulLines(text, /^%%/);
  const header = lines.shift() ?? '';
  const head = /^(flowchart|graph)\b/i.exec(header);
  if (!head) {
    throw new ImportError('Only Mermaid flowcharts ("flowchart TD" or "graph LR") can be imported');
  }
  const warnings: string[] = [];
  const nodes = new Map<string, RawNode>();
  const edges: RawEdge[] = [];
  const groups: RawGroup[] = [];
  const stack: string[] = [];
  let title = 'Imported flowchart';

  const touch = (id: string, shape: { label: string; type: string } | null): void => {
    const existing = nodes.get(id);
    const group = stack[stack.length - 1];
    if (!existing) {
      nodes.set(id, {
        id,
        label: shape?.label ?? id,
        type: shape?.type ?? 'default',
        groupId: group,
      });
    } else if (shape) {
      existing.label = shape.label;
      existing.type = shape.type;
    }
  };

  const readNode = (src: string): { id: string; rest: string } | null => {
    // Strip `:::class` styling.
    const m = NODE_REF.exec(src);
    if (!m) return null;
    const id = m[1] as string;
    let consumed = m[0].length;
    const shapeText = m[2];
    touch(id, shapeText ? parseShape(shapeText.trim()) : null);
    const style = /^:::[\w-]+/.exec(src.slice(consumed));
    if (style) consumed += style[0].length;
    return { id, rest: src.slice(consumed).trim() };
  };

  const statement = (stmt: string): void => {
    const sub = /^subgraph\s+(.+)$/i.exec(stmt);
    if (sub) {
      const spec = (sub[1] ?? '').trim();
      const withTitle = /^([A-Za-z_][\w-]*)\s*\[\s*"?(.*?)"?\s*\]$/s.exec(spec);
      const id =
        withTitle?.[1] ?? (/^[A-Za-z_][\w-]*$/.test(spec) ? spec : `group${groups.length + 1}`);
      const name = withTitle?.[2] ?? spec.replace(/^"|"$/g, '');
      groups.push({ id, label: unlabel(name), parentId: stack[stack.length - 1] });
      stack.push(id);
      return;
    }
    if (/^end$/i.test(stmt)) {
      stack.pop();
      return;
    }
    if (/^(direction|style|classDef|class|click|linkStyle)\b/i.test(stmt)) return;
    if (/^title\s*:/i.test(stmt)) {
      title = stmt.replace(/^title\s*:/i, '').trim();
      return;
    }
    let cur = readNode(stmt);
    if (!cur) {
      warnings.push(`Skipped unsupported line: ${stmt.slice(0, 60)}`);
      return;
    }
    // Handles chains and `A & B --> C` style fan-out only for the simple chain form.
    while (cur.rest) {
      const link = LINK.exec(cur.rest);
      if (!link) {
        warnings.push(`Skipped unsupported syntax near: ${cur.rest.slice(0, 40)}`);
        return;
      }
      const op = (link[1] ?? '').trim();
      let edgeLabel = link[2]
        ? unlabel(/^"(.*)"$/s.exec(link[2].trim())?.[1] ?? link[2].trim())
        : undefined;
      const inline = /^(?:--|-\.|==)\s+(.+?)\s+(?:-->|---|\.->|==>)$/s.exec(op);
      if (inline) edgeLabel = unlabel(inline[1] ?? '');
      const next = readNode(cur.rest.slice(link[0].length));
      if (!next) {
        warnings.push(`Skipped incomplete connection: ${cur.rest.slice(0, 40)}`);
        return;
      }
      edges.push({
        source: cur.id,
        target: next.id,
        label: edgeLabel,
        directed: /(-->|==>|\.->|--[xo])$/.test(op),
      });
      cur = next;
    }
  };

  const first = header.slice(head[0].length).trim();
  if (first && !/^(TD|TB|BT|LR|RL)$/i.test(first)) {
    for (const s of splitStatements(first)) statement(s);
  }
  for (const line of lines) for (const s of splitStatements(line)) statement(s);

  return buildImported({
    title,
    kind: 'flowchart',
    nodes: [...nodes.values()],
    edges,
    groups,
    warnings,
    layout: true,
  });
}
