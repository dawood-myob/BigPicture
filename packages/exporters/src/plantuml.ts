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

const KEYWORD_FOR: Record<Shape, string> = {
  rect: 'rectangle',
  rounded: 'component',
  diamond: 'diamond',
  pill: 'usecase',
  cylinder: 'database',
  ellipse: 'cloud',
};

const TYPE_FOR: Record<string, string> = {
  rectangle: 'default',
  component: 'process',
  card: 'process',
  agent: 'process',
  node: 'process',
  artifact: 'default',
  file: 'default',
  folder: 'default',
  frame: 'default',
  stack: 'default',
  label: 'default',
  hexagon: 'default',
  interface: 'default',
  boundary: 'default',
  control: 'process',
  entity: 'default',
  collections: 'default',
  database: 'database',
  storage: 'database',
  queue: 'database',
  diamond: 'decision',
  usecase: 'terminator',
  circle: 'event',
  cloud: 'event',
  actor: 'person',
  person: 'person',
};
const KEYWORDS = Object.keys(TYPE_FOR);
const CONTAINERS = new Set([
  'package',
  'rectangle',
  'node',
  'frame',
  'folder',
  'cloud',
  'database',
  'namespace',
  'component',
  'card',
]);
const RESERVED = new Set([
  ...KEYWORDS,
  'package',
  'namespace',
  'as',
  'title',
  'end',
  'note',
  'skinparam',
  'left',
  'top',
  'right',
  'bottom',
]);

const text = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F]/g, '')
    .trim() || ' ';

/** Exports as a PlantUML component diagram. PlantUML lays the diagram out itself. */
export function toPlantUml(d: Diagram): string {
  const ids = safeIds([...d.nodes.map((n) => n.id), ...d.groups.map((g) => g.id)], RESERVED);
  const out: string[] = ['@startuml', `title ${text(d.title)}`];
  const emitNode = (n: Diagram['nodes'][number], indent: string) => {
    out.push(
      `${indent}${KEYWORD_FOR[shapeFor(n.type)]} "${text(n.label || n.id)}" as ${ids.get(n.id)}`,
    );
  };
  const seen = new Set<string>();
  const emitGroup = (groupId: string, indent: string) => {
    if (seen.has(groupId)) return;
    seen.add(groupId);
    const g = d.groups.find((x) => x.id === groupId);
    if (!g) return;
    out.push(`${indent}package "${text(g.label)}" as ${ids.get(g.id)} {`);
    for (const n of d.nodes.filter((x) => x.groupId === g.id)) emitNode(n, `${indent}  `);
    for (const child of d.groups.filter((x) => x.parentId === g.id))
      emitGroup(child.id, `${indent}  `);
    out.push(`${indent}}`);
  };
  for (const n of d.nodes.filter((x) => !x.groupId)) emitNode(n, '');
  for (const g of d.groups.filter((x) => !x.parentId)) emitGroup(g.id, '');
  for (const g of d.groups) emitGroup(g.id, '');
  for (const e of d.edges) {
    const arrow = e.directed ? '-->' : '--';
    out.push(
      `${ids.get(e.source)} ${arrow} ${ids.get(e.target)}${e.label?.trim() ? ` : ${text(e.label)}` : ''}`,
    );
  }
  out.push('@enduml');
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------- import

const unquote = (s: string): string => {
  const t = s.trim();
  return /^"(.*)"$/s.test(t) ? t.slice(1, -1) : t;
};
const ID = '[A-Za-z_][\\w.]*|"[^"]+"';
const DECL = new RegExp(
  `^(${KEYWORDS.concat([...CONTAINERS]).join('|')})\\s+("[^"]+"|[A-Za-z_][\\w.]*)(?:\\s+as\\s+(${ID}))?\\s*(\\{)?$`,
  'i',
);
const PACKAGE = new RegExp(
  `^(package|namespace)\\s+("[^"]+"|[^{\\s][^{]*?)(?:\\s+as\\s+(${ID}))?\\s*\\{$`,
  'i',
);
const EDGE = new RegExp(
  `^(${ID})\\s+(<?[-.]+(?:\\[[^\\]]*\\])?[-.]*(?:left|right|up|down|l|r|u|d)?[-.]*>{0,2}|<[-.]+>?)\\s+(${ID})(?:\\s*:\\s*(.*))?$`,
  'i',
);

/** Imports a PlantUML component / deployment style diagram (elements, packages and arrows). */
export function fromPlantUml(source: string): ImportResult {
  assertImportSize(source);
  const lines = meaningfulLines(source, /^'/);
  if (!lines.some((l) => /^@startuml\b/i.test(l))) {
    throw new ImportError('This does not look like PlantUML (no @startuml found)');
  }
  const warnings: string[] = [];
  const nodes = new Map<string, RawNode>();
  const groups: RawGroup[] = [];
  const edges: RawEdge[] = [];
  const stack: string[] = [];
  let title = 'Imported PlantUML diagram';

  const idOf = (s: string): string => unquote(s);
  const ensure = (id: string): void => {
    if (!nodes.has(id))
      nodes.set(id, { id, label: id, type: 'default', groupId: stack[stack.length - 1] });
  };

  for (const line of lines) {
    if (/^@(startuml|enduml)/i.test(line)) continue;
    if (
      /^(skinparam|left to right direction|top to bottom direction|hide|show|!|scale|header|footer|legend|end legend)/i.test(
        line,
      )
    )
      continue;
    const t = /^title\s+(.+)$/i.exec(line);
    if (t) {
      title = (t[1] ?? '').trim();
      continue;
    }
    if (line === '}') {
      stack.pop();
      continue;
    }
    const pkg = PACKAGE.exec(line);
    if (pkg) {
      const name = unquote(pkg[2] ?? '');
      const id = pkg[3] ? idOf(pkg[3]) : `group${groups.length + 1}`;
      groups.push({ id, label: name, parentId: stack[stack.length - 1] });
      stack.push(id);
      continue;
    }
    const decl = DECL.exec(line);
    if (decl) {
      const keyword = (decl[1] ?? '').toLowerCase();
      const name = unquote(decl[2] ?? '');
      const id = decl[3] ? idOf(decl[3]) : name;
      if (decl[4]) {
        if (CONTAINERS.has(keyword)) {
          groups.push({ id, label: name, parentId: stack[stack.length - 1] });
          stack.push(id);
        } else {
          warnings.push(`Skipped block for "${name}"`);
        }
        continue;
      }
      const type = TYPE_FOR[keyword];
      if (type === undefined) {
        warnings.push(`Skipped unsupported element: ${line.slice(0, 60)}`);
        continue;
      }
      nodes.set(id, { id, label: name, type, groupId: stack[stack.length - 1] });
      continue;
    }
    const edge = EDGE.exec(line);
    if (edge) {
      let from = idOf(edge[1] ?? '');
      let to = idOf(edge[3] ?? '');
      const arrow = edge[2] ?? '';
      const reversed = arrow.startsWith('<') && !arrow.endsWith('>');
      if (reversed) [from, to] = [to, from];
      ensure(from);
      ensure(to);
      edges.push({
        source: from,
        target: to,
        label: edge[4]?.trim() || undefined,
        directed: arrow.includes('>') || arrow.includes('<'),
      });
      continue;
    }
    warnings.push(`Skipped unsupported line: ${line.slice(0, 60)}`);
  }

  return buildImported({
    title,
    kind: 'generic',
    nodes: [...nodes.values()],
    edges,
    groups,
    warnings,
    layout: true,
  });
}
