import type { Diagram } from '@bigpicture/diagram-model';
import type { AppContext, AuthUser } from '../../context.js';

type Me = AuthUser & { companyId: string };

const MAX_DIAGRAMS = 500;
const MAX_ENTITIES = 200;
const MAX_LINKS = 300;
/** An element used by more diagrams than this is listed but not used to connect diagrams. */
const HUB_LIMIT = 40;

/** Words that name a step or a state rather than a thing, so they must not connect diagrams. */
const GENERIC_LABELS = new Set([
  'start',
  'end',
  'begin',
  'stop',
  'finish',
  'finished',
  'done',
  'yes',
  'no',
  'true',
  'false',
  'ok',
  'else',
  'other',
  'n/a',
  'tbd',
  'error',
  'success',
  'failure',
]);

const CONTROL_TYPES = new Set([
  'start',
  'end',
  'terminator',
  'decision',
  'start event',
  'end event',
  'intermediate event',
  'exclusive gateway',
  'parallel gateway',
]);

/** Case, spacing and edge punctuation are ignored when deciding that two labels name the same thing. */
export function normaliseLabel(label: string): string {
  return label
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:!?()[\]{}"'`-]+|[\s.,;:!?()[\]{}"'`-]+$/g, '');
}

export interface GraphDiagram {
  id: string;
  title: string;
  kind: string;
  status: string;
  version: number;
  model: Diagram;
}

export interface KnowledgeEntity {
  key: string;
  label: string;
  types: string[];
  diagramCount: number;
  occurrences: { diagramId: string; nodeId: string; type: string }[];
  connectedTo: { label: string; count: number }[];
}

export interface KnowledgeLink {
  a: string;
  b: string;
  weight: number;
  shared: string[];
}

export interface KnowledgeGraph {
  diagrams: {
    id: string;
    title: string;
    kind: string;
    status: string;
    version: number;
    nodeCount: number;
    sharedEntities: number;
  }[];
  entities: KnowledgeEntity[];
  links: KnowledgeLink[];
  truncated: boolean;
  note: string;
}

const NOTE =
  'Elements are matched only when their labels are identical apart from capitals and spacing. A different name for the same thing is not linked, and the same name for different things is. Treat these links as hints to check, not facts.';

/** Pure: builds the cross-diagram graph from diagrams already loaded. */
export function buildKnowledgeGraph(
  diagrams: GraphDiagram[],
  opts: { truncated?: boolean } = {},
): KnowledgeGraph {
  interface Acc {
    label: string;
    types: Set<string>;
    diagrams: Set<string>;
    occurrences: KnowledgeEntity['occurrences'];
    connected: Map<string, { label: string; count: number }>;
  }
  const entities = new Map<string, Acc>();

  for (const d of diagrams) {
    const keyOf = new Map<string, string>();
    for (const n of d.model.nodes) {
      const key = normaliseLabel(n.label);
      if (key.length < 2 || GENERIC_LABELS.has(key)) continue;
      if (CONTROL_TYPES.has(n.type.toLowerCase())) continue;
      keyOf.set(n.id, key);
      let acc = entities.get(key);
      if (!acc) {
        acc = {
          label: n.label.replace(/\s+/g, ' ').trim(),
          types: new Set(),
          diagrams: new Set(),
          occurrences: [],
          connected: new Map(),
        };
        entities.set(key, acc);
      }
      acc.types.add(n.type);
      acc.diagrams.add(d.id);
      acc.occurrences.push({ diagramId: d.id, nodeId: n.id, type: n.type });
    }
    for (const e of d.model.edges) {
      const from = keyOf.get(e.source);
      const to = keyOf.get(e.target);
      if (!from || !to || from === to) continue;
      for (const [self, other] of [
        [from, to],
        [to, from],
      ] as const) {
        const acc = entities.get(self);
        const otherLabel = entities.get(other)?.label;
        if (!acc || !otherLabel) continue;
        const known = acc.connected.get(other);
        if (known) known.count++;
        else acc.connected.set(other, { label: otherLabel, count: 1 });
      }
    }
  }

  const shared = [...entities.entries()]
    .filter(([, acc]) => acc.diagrams.size >= 2)
    .sort((x, y) => y[1].diagrams.size - x[1].diagrams.size || x[0].localeCompare(y[0]));

  const pairs = new Map<string, { a: string; b: string; labels: string[] }>();
  const sharedCount = new Map<string, number>();
  for (const [, acc] of shared) {
    const ids = [...acc.diagrams].sort();
    for (const id of ids) sharedCount.set(id, (sharedCount.get(id) ?? 0) + 1);
    if (ids.length > HUB_LIMIT) continue;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i] as string;
        const b = ids[j] as string;
        const key = `${a}|${b}`;
        const pair = pairs.get(key) ?? { a, b, labels: [] };
        pair.labels.push(acc.label);
        pairs.set(key, pair);
      }
    }
  }

  const links = [...pairs.values()]
    .map((p) => ({ a: p.a, b: p.b, weight: p.labels.length, shared: p.labels.slice(0, 8) }))
    .sort((x, y) => y.weight - x.weight || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
    .slice(0, MAX_LINKS);

  return {
    diagrams: diagrams
      .map((d) => ({
        id: d.id,
        title: d.title,
        kind: d.kind,
        status: d.status,
        version: d.version,
        nodeCount: d.model.nodes.length,
        sharedEntities: sharedCount.get(d.id) ?? 0,
      }))
      .sort((x, y) => y.sharedEntities - x.sharedEntities || x.title.localeCompare(y.title)),
    entities: shared.slice(0, MAX_ENTITIES).map(([key, acc]) => ({
      key,
      label: acc.label,
      types: [...acc.types].sort(),
      diagramCount: acc.diagrams.size,
      occurrences: acc.occurrences.slice(0, 50),
      connectedTo: [...acc.connected.values()]
        .sort((x, y) => y.count - x.count || x.label.localeCompare(y.label))
        .slice(0, 10),
    })),
    links,
    truncated: Boolean(opts.truncated) || shared.length > MAX_ENTITIES,
    note: NOTE,
  };
}

export async function loadKnowledgeGraph(ctx: AppContext, me: Me): Promise<KnowledgeGraph> {
  const rows = await ctx.db.query<{
    id: string;
    title: string;
    kind: string;
    status: string;
    version: number;
    model: Diagram;
  }>(
    `SELECT id, title, kind, status, version, model FROM diagrams
     WHERE company_id = $1 ORDER BY updated_at DESC LIMIT ${MAX_DIAGRAMS + 1}`,
    [me.companyId],
  );
  const truncated = rows.length > MAX_DIAGRAMS;
  return buildKnowledgeGraph(rows.slice(0, MAX_DIAGRAMS), { truncated });
}
