import * as Y from 'yjs';
import { repairDiagram, SCHEMA_VERSION, type Diagram } from '@bigpicture/diagram-model';

/**
 * How a diagram lives inside a Yjs document.
 *
 * - `meta` holds the diagram-level fields.
 * - `nodes`, `edges` and `groups` map an element id to a nested map of that element's properties, so
 *   two people changing different properties of one node (a rename and a move) both win.
 * - `$seq` keeps the element order stable between sessions; it is not part of the diagram.
 */
export const COLLECTIONS = ['nodes', 'edges', 'groups'] as const;
type Collection = (typeof COLLECTIONS)[number];
const SEQ = '$seq';
const META_KEYS = ['kind', 'title', 'description', 'ambiguities'] as const;

/** Origin tag for changes the server makes itself (reverts, restores). */
export const SERVER_ORIGIN = 'bigpicture:server';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const meta = (doc: Y.Doc) => doc.getMap<unknown>('meta');
const collection = (doc: Y.Doc, name: Collection) => doc.getMap<Y.Map<unknown>>(name);

/** True until a diagram has been written into the document. */
export const isEmptyDoc = (doc: Y.Doc): boolean => !meta(doc).has('kind');

function syncElement(
  map: Y.Map<Y.Map<unknown>>,
  element: { id: string } & Record<string, unknown>,
  nextSeq: () => number,
): void {
  let target = map.get(element.id);
  if (!target) {
    target = new Y.Map<unknown>();
    map.set(element.id, target);
    target.set(SEQ, nextSeq());
  }
  for (const [key, value] of Object.entries(element)) {
    if (key === 'id' || value === undefined) continue;
    if (!same(target.get(key), value)) target.set(key, value);
  }
  for (const key of [...target.keys()]) {
    if (key !== SEQ && (!(key in element) || element[key] === undefined)) target.delete(key);
  }
}

/**
 * Makes the document match `next`, touching only what differs, so concurrent edits from other people
 * are kept. Returns false when nothing changed.
 */
export function writeDiagram(doc: Y.Doc, next: Diagram, origin: unknown = null): boolean {
  let changed = false;
  const onUpdate = () => {
    changed = true;
  };
  doc.on('update', onUpdate);
  try {
    doc.transact(() => {
      const m = meta(doc);
      const fields: Record<(typeof META_KEYS)[number], unknown> = {
        kind: next.kind,
        title: next.title,
        description: next.description,
        ambiguities: next.ambiguities,
      };
      for (const key of META_KEYS) {
        const value = fields[key];
        if (value === undefined) {
          if (m.has(key)) m.delete(key);
        } else if (!same(m.get(key), value)) m.set(key, value);
      }
      for (const name of COLLECTIONS) {
        const map = collection(doc, name);
        const elements = next[name] as Array<{ id: string } & Record<string, unknown>>;
        const wanted = new Set(elements.map((e) => e.id));
        for (const id of [...map.keys()]) if (!wanted.has(id)) map.delete(id);
        let seq = Math.max(-1, ...[...map.values()].map((e) => Number(e.get(SEQ) ?? -1)));
        for (const element of elements) syncElement(map, element, () => ++seq);
      }
    }, origin);
  } finally {
    doc.off('update', onUpdate);
  }
  return changed;
}

/** Reads the document back as a diagram, dropping anything left dangling by concurrent edits. */
export function readDiagram(doc: Y.Doc): Diagram {
  const m = meta(doc);
  const list = (name: Collection) =>
    [...collection(doc, name).entries()]
      .map(([id, ym]) => ({ id, json: ym.toJSON() as Record<string, unknown> }))
      .sort(
        (a, b) => Number(a.json[SEQ] ?? 0) - Number(b.json[SEQ] ?? 0) || a.id.localeCompare(b.id),
      )
      .map(({ id, json }) => {
        const { [SEQ]: _seq, ...rest } = json;
        return { ...rest, id };
      });
  const description = m.get('description');
  const diagram = {
    schemaVersion: SCHEMA_VERSION,
    kind: m.get('kind') ?? 'generic',
    title: m.get('title') ?? 'Untitled diagram',
    ...(typeof description === 'string' ? { description } : {}),
    nodes: list('nodes'),
    edges: list('edges'),
    groups: list('groups'),
    ambiguities: (m.get('ambiguities') as unknown[] | undefined) ?? [],
  } as unknown as Diagram;
  return repairDiagram(diagram);
}

/** Builds a fresh document holding `diagram` (the starting point of a live editing session). */
export function createDiagramDoc(diagram: Diagram): Y.Doc {
  const doc = new Y.Doc();
  writeDiagram(doc, diagram, SERVER_ORIGIN);
  return doc;
}

/** Types an undo manager should track so a person only undoes their own changes. */
export const trackedTypes = (doc: Y.Doc): (Y.Map<unknown> | Y.Map<Y.Map<unknown>>)[] => [
  meta(doc),
  ...COLLECTIONS.map((c) => collection(doc, c)),
];

export { Y };
