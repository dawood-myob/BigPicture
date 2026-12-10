import {
  autoLayout,
  parseDiagram,
  repairDiagram,
  type Diagram,
  type DiagramKind,
} from '@bigpicture/diagram-model';

export interface ImportResult {
  diagram: Diagram;
  /** Things in the source that could not be represented and were skipped or simplified. */
  warnings: string[];
}

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

export interface RawNode {
  id: string;
  label: string;
  type?: string;
  groupId?: string | undefined;
  position?: { x: number; y: number };
  size?: { width: number; height: number };
}
export interface RawEdge {
  source: string;
  target: string;
  label?: string | undefined;
  directed?: boolean;
}
export interface RawGroup {
  id: string;
  label: string;
  parentId?: string | undefined;
}

export const MAX_IMPORT_CHARS = 2_000_000;

export function assertImportSize(text: string): void {
  if (text.length > MAX_IMPORT_CHARS) throw new ImportError('The file is too large to import');
}

/** Builds a validated diagram from parsed parts. Imported diagrams carry no confidence data. */
export function buildImported(input: {
  title: string;
  kind: DiagramKind;
  nodes: RawNode[];
  edges: RawEdge[];
  groups: RawGroup[];
  warnings: string[];
  /** Run an automatic layout (for formats that carry no coordinates). */
  layout: boolean;
}): ImportResult {
  if (input.nodes.length === 0) throw new ImportError('No diagram elements were found');
  const nodeIds = new Set(input.nodes.map((n) => n.id));
  const groupIds = new Set(input.groups.map((g) => g.id));
  const edges = input.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
  if (edges.length < input.edges.length) {
    input.warnings.push(
      `${input.edges.length - edges.length} connections point to unknown elements and were skipped`,
    );
  }
  input.edges = edges;
  input.nodes = input.nodes.map((n) =>
    n.groupId && !groupIds.has(n.groupId) ? { ...n, groupId: undefined } : n,
  );
  input.groups = input.groups.map((g) =>
    g.parentId && !groupIds.has(g.parentId) ? { ...g, parentId: undefined } : g,
  );
  const raw = {
    title: input.title.slice(0, 300) || 'Imported diagram',
    kind: input.kind,
    nodes: input.nodes.map((n) => ({
      id: n.id,
      label: n.label.slice(0, 500),
      type: n.type ?? 'default',
      ...(n.groupId ? { groupId: n.groupId } : {}),
      ...(n.position ? { position: n.position } : {}),
      ...(n.size ? { size: n.size } : {}),
      source: 'user' as const,
    })),
    edges: input.edges.map((e, i) => ({
      id: `e${i + 1}`,
      source: e.source,
      target: e.target,
      ...(e.label ? { label: e.label.slice(0, 500) } : {}),
      directed: e.directed ?? true,
    })),
    groups: input.groups.map((g) => ({
      id: g.id,
      label: g.label.slice(0, 500),
      ...(g.parentId ? { parentId: g.parentId } : {}),
    })),
  };
  const parsed = parseDiagram(raw);
  if (!parsed.ok)
    throw new ImportError(
      `The file could not be turned into a diagram: ${parsed.errors.slice(0, 3).join('; ')}`,
    );
  let diagram = repairDiagram(parsed.diagram);
  if (input.layout) diagram = autoLayout(diagram, { direction: 'TB' });
  return { diagram, warnings: input.warnings };
}

/** Makes ids unique and safe for the text formats that only allow word characters. */
export function safeIds(
  ids: string[],
  reserved: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const used = new Set<string>();
  const map = new Map<string, string>();
  for (const id of ids) {
    let base = id.replace(/[^A-Za-z0-9_]/g, '_') || 'n';
    if (/^[0-9]/.test(base) || reserved.has(base.toLowerCase())) base = `id_${base}`;
    let candidate = base;
    let n = 2;
    while (used.has(candidate)) candidate = `${base}_${n++}`;
    used.add(candidate);
    map.set(id, candidate);
  }
  return map;
}

/** Splits text into trimmed non-empty lines, dropping `'` / `%%` comment lines. */
export const meaningfulLines = (text: string, comment: RegExp): string[] =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !comment.test(l));
