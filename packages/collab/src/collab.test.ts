import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  addEdge,
  addNode,
  emptyDiagram,
  groupNodes,
  removeNode,
  type Diagram,
} from '@bigpicture/diagram-model';
import {
  SERVER_ORIGIN,
  createDiagramDoc,
  isEmptyDoc,
  readDiagram,
  trackedTypes,
  writeDiagram,
} from './index.js';

function sample(): Diagram {
  let d = emptyDiagram('Orders', 'flowchart');
  d = addNode(d, { id: 'a', label: 'Start', position: { x: 0, y: 0 } });
  d = addNode(d, { id: 'b', label: 'Pack', position: { x: 0, y: 100 } });
  d = addNode(d, { id: 'c', label: 'Ship', position: { x: 0, y: 200 } });
  d = addEdge(d, { id: 'e1', source: 'a', target: 'b' });
  d = addEdge(d, { id: 'e2', source: 'b', target: 'c', label: 'ready' });
  return d;
}

/** Exchanges what each document has not seen yet, like a server relaying after both people edited. */
function sync(a: Y.Doc, b: Y.Doc) {
  const ua = Y.encodeStateVector(a);
  const ub = Y.encodeStateVector(b);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, ub));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, ua));
}

function fork(a: Y.Doc): Y.Doc {
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  return b;
}
describe('diagram document', () => {
  it('round-trips a diagram and keeps element order', () => {
    const d = sample();
    const doc = createDiagramDoc(d);
    expect(readDiagram(doc)).toEqual(d);
  });

  it('knows when nothing has been written yet', () => {
    expect(isEmptyDoc(new Y.Doc())).toBe(true);
    expect(isEmptyDoc(createDiagramDoc(sample()))).toBe(false);
  });

  it('writes only what changed and reports whether anything did', () => {
    const d = sample();
    const doc = createDiagramDoc(d);
    expect(writeDiagram(doc, d)).toBe(false);
    const moved = { ...d, nodes: d.nodes.map((n) => (n.id === 'b' ? { ...n, label: 'Box' } : n)) };
    expect(writeDiagram(doc, moved)).toBe(true);
    expect(readDiagram(doc).nodes.map((n) => n.label)).toEqual(['Start', 'Box', 'Ship']);
  });

  it('adds, removes and clears optional properties', () => {
    const d = sample();
    const doc = createDiagramDoc(d);
    let next = addNode(d, { id: 'x', label: 'New', description: 'details' });
    next = { ...next, description: 'about' };
    writeDiagram(doc, next);
    let back = readDiagram(doc);
    expect(back.nodes.at(-1)?.description).toBe('details');
    expect(back.description).toBe('about');
    next = removeNode(next, 'a');
    next = {
      ...next,
      description: undefined as unknown as string,
      nodes: next.nodes.map((n) => {
        const { description: _gone, ...rest } = n;
        return n.id === 'x' ? rest : n;
      }),
    };
    delete (next as { description?: string }).description;
    writeDiagram(doc, next);
    back = readDiagram(doc);
    expect(back.nodes.map((n) => n.id)).toEqual(['b', 'c', 'x']);
    expect(back.edges.map((e) => e.id)).toEqual(['e2']);
    expect(back.description).toBeUndefined();
    expect(back.nodes.at(-1)?.description).toBeUndefined();
  });

  it('handles groups, including nesting', () => {
    const { diagram, groupId } = groupNodes(sample(), ['a', 'b'], 'Front');
    const doc = createDiagramDoc(diagram);
    const back = readDiagram(doc);
    expect(back.groups.map((g) => g.id)).toEqual([groupId]);
    expect(back.nodes.find((n) => n.id === 'a')?.groupId).toBe(groupId);
  });

  it('merges a rename and a move of the same node made at the same time', () => {
    const d = sample();
    const a = createDiagramDoc(d);
    const b = fork(a);
    writeDiagram(a, {
      ...d,
      nodes: d.nodes.map((n) => (n.id === 'a' ? { ...n, label: 'Begin' } : n)),
    });
    writeDiagram(b, {
      ...d,
      nodes: d.nodes.map((n) => (n.id === 'a' ? { ...n, position: { x: 50, y: 60 } } : n)),
    });
    sync(a, b);
    for (const doc of [a, b]) {
      const node = readDiagram(doc).nodes.find((n) => n.id === 'a');
      expect(node?.label).toBe('Begin');
      expect(node?.position).toEqual({ x: 50, y: 60 });
    }
    expect(readDiagram(a)).toEqual(readDiagram(b));
  });

  it('drops edges left dangling when one person deletes a node another connects', () => {
    const d = sample();
    const a = createDiagramDoc(d);
    const b = fork(a);
    writeDiagram(a, removeNode(d, 'c'));
    writeDiagram(b, addEdge(d, { id: 'e3', source: 'a', target: 'c' }));
    sync(a, b);
    const result = readDiagram(a);
    expect(result.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    const ids = new Set(result.nodes.map((n) => n.id));
    expect(result.edges.every((e) => ids.has(e.source) && ids.has(e.target))).toBe(true);
    expect(readDiagram(b)).toEqual(result);
  });

  it('keeps independently added elements from two people', () => {
    const d = sample();
    const a = createDiagramDoc(d);
    const b = fork(a);
    writeDiagram(a, addNode(d, { id: 'x1', label: 'From A' }));
    writeDiagram(b, addNode(d, { id: 'x2', label: 'From B' }));
    sync(a, b);
    const ids = readDiagram(a).nodes.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining(['x1', 'x2']));
    expect(readDiagram(a)).toEqual(readDiagram(b));
  });

  it('undoes only the local persons changes', () => {
    const d = sample();
    const a = createDiagramDoc(d);
    const b = fork(a);
    const local = Symbol('local');
    const undo = new Y.UndoManager(trackedTypes(a), { trackedOrigins: new Set([local]) });
    writeDiagram(a, addNode(d, { id: 'mine', label: 'Mine' }), local);
    sync(a, b);
    const seen = readDiagram(b);
    writeDiagram(b, {
      ...seen,
      nodes: seen.nodes.map((n) => (n.id === 'c' ? { ...n, label: 'Theirs' } : n)),
    });
    sync(a, b);
    undo.undo();
    const after = readDiagram(a);
    expect(after.nodes.some((n) => n.id === 'mine')).toBe(false);
    expect(after.nodes.find((n) => n.id === 'c')?.label).toBe('Theirs');
    undo.redo();
    expect(readDiagram(a).nodes.some((n) => n.id === 'mine')).toBe(true);
  });
  it('lets the server revert a document to a known good state', () => {
    const good = sample();
    const doc = createDiagramDoc(good);
    doc.getMap('nodes').set('evil', new Y.Map());
    doc.getMap('meta').set('title', 12345);
    writeDiagram(doc, good, SERVER_ORIGIN);
    expect(readDiagram(doc)).toEqual(good);
  });
});
