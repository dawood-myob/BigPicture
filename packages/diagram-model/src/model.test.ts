import { describe, expect, it } from 'vitest';
import {
  addEdge,
  addNode,
  autoLayout,
  describeChanges,
  diffDiagrams,
  emptyDiagram,
  flagLowConfidence,
  groupNodes,
  parseDiagram,
  removeGroup,
  removeNode,
  repairDiagram,
  resolveAmbiguity,
  searchText,
  unresolvedAmbiguities,
} from './index.js';

function sample() {
  let d = emptyDiagram('Sample', 'flowchart');
  d = addNode(d, { id: 'a', label: 'Start' });
  d = addNode(d, { id: 'b', label: 'Do work' });
  d = addNode(d, { id: 'c', label: 'End' });
  d = addEdge(d, { id: 'e1', source: 'a', target: 'b' });
  d = addEdge(d, { id: 'e2', source: 'b', target: 'c', label: 'done' });
  return d;
}

describe('parseDiagram', () => {
  it('applies defaults to minimal input', () => {
    const r = parseDiagram({ nodes: [{ id: 'x', label: 'X' }] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.diagram.kind).toBe('generic');
      expect(r.diagram.nodes[0]?.confidence).toBe(1);
      expect(r.diagram.nodes[0]?.position).toEqual({ x: 0, y: 0 });
    }
  });

  it('rejects dangling edges and duplicate ids', () => {
    const r = parseDiagram({
      nodes: [
        { id: 'x', label: 'X' },
        { id: 'x', label: 'Again' },
      ],
      edges: [{ id: 'e', source: 'x', target: 'nope' }],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join('\n')).toMatch(/Duplicate node id/);
      expect(r.errors.join('\n')).toMatch(/unknown target/);
    }
  });

  it('rejects group cycles', () => {
    const r = parseDiagram({
      groups: [
        { id: 'g1', label: 'one', parentId: 'g2' },
        { id: 'g2', label: 'two', parentId: 'g1' },
      ],
    });
    expect(r.ok).toBe(false);
  });

  it('rejects confidence outside 0..1', () => {
    expect(parseDiagram({ nodes: [{ id: 'x', label: 'X', confidence: 2 }] }).ok).toBe(false);
  });

  it('rejects non-object input', () => {
    expect(parseDiagram('hello').ok).toBe(false);
  });
});

describe('operations', () => {
  it('removing a node removes its edges', () => {
    const d = removeNode(sample(), 'b');
    expect(d.nodes.map((n) => n.id)).toEqual(['a', 'c']);
    expect(d.edges).toHaveLength(0);
  });

  it('groups nodes and ungroups to the parent', () => {
    const { diagram, groupId } = groupNodes(sample(), ['a', 'b'], 'Team');
    expect(diagram.nodes.find((n) => n.id === 'a')?.groupId).toBe(groupId);
    expect(parseDiagram(diagram).ok).toBe(true);
    const back = removeGroup(diagram, groupId);
    expect(back.groups).toHaveLength(0);
    expect(back.nodes.every((n) => n.groupId === undefined)).toBe(true);
  });

  it('flags low-confidence items and lets the user resolve them', () => {
    let d = sample();
    d = { ...d, nodes: d.nodes.map((n) => (n.id === 'b' ? { ...n, confidence: 0.4 } : n)) };
    d = flagLowConfidence(d);
    expect(unresolvedAmbiguities(d)).toHaveLength(1);
    // Idempotent: flagging again does not duplicate.
    expect(unresolvedAmbiguities(flagLowConfidence(d))).toHaveLength(1);
    const id = unresolvedAmbiguities(d)[0]?.id as string;
    expect(unresolvedAmbiguities(resolveAmbiguity(d, id, 'yes'))).toHaveLength(0);
  });

  it('repairs untrusted output', () => {
    const broken = {
      ...sample(),
      edges: [
        ...sample().edges,
        { id: 'bad', source: 'a', target: 'ghost', type: 'default', directed: true, confidence: 1 },
      ],
      nodes: [...sample().nodes, { ...sample().nodes[0]!, label: 'duplicate' }],
    };
    const fixed = repairDiagram(broken);
    expect(parseDiagram(fixed).ok).toBe(true);
    expect(fixed.nodes).toHaveLength(3);
    expect(fixed.edges).toHaveLength(2);
  });

  it('lays out nodes in layers following edge direction', () => {
    const d = autoLayout(sample());
    const y = (id: string) => d.nodes.find((n) => n.id === id)?.position.y ?? -1;
    expect(y('a')).toBeLessThan(y('b'));
    expect(y('b')).toBeLessThan(y('c'));
  });

  it('autoLayout copes with cycles', () => {
    const d = autoLayout(addEdge(sample(), { source: 'c', target: 'a' }));
    expect(d.nodes).toHaveLength(3);
  });
});

describe('diffDiagrams', () => {
  it('reports added, removed and changed items', () => {
    const before = sample();
    let after = removeNode(before, 'c');
    after = addNode(after, { id: 'd', label: 'New' });
    after = {
      ...after,
      nodes: after.nodes.map((n) => (n.id === 'a' ? { ...n, label: 'Begin' } : n)),
    };
    const diff = diffDiagrams(before, after);
    expect(diff.nodes.added).toEqual(['d']);
    expect(diff.nodes.removed).toEqual(['c']);
    expect(diff.nodes.changed).toEqual(['a']);
    expect(diff.edges.removed).toEqual(['e2']);
    expect(diff.isEmpty).toBe(false);
    expect(diffDiagrams(before, before).isEmpty).toBe(true);
  });
});

describe('searchText', () => {
  it('collects labels and descriptions', () => {
    const text = searchText(sample());
    expect(text).toContain('Do work');
    expect(text).toContain('done');
  });
});

describe('describeChanges', () => {
  it('lists added, removed and changed elements with the properties that differ', () => {
    const before = sample();
    let after = removeNode(before, 'c');
    after = addNode(after, { id: 'd', label: 'Review' });
    after = {
      ...after,
      title: 'Renamed',
      nodes: after.nodes.map((n) =>
        n.id === 'a' ? { ...n, label: 'Begin', position: { x: 9, y: 9 } } : n,
      ),
    };
    const changes = describeChanges(before, after);
    expect(changes).toContainEqual({
      element: 'node',
      id: 'a',
      label: 'Begin',
      change: 'changed',
      fields: ['label', 'position'],
    });
    expect(changes.filter((c) => c.change === 'added').map((c) => c.id)).toEqual(['d']);
    expect(changes.filter((c) => c.change === 'removed').map((c) => c.id)).toContain('c');
    expect(changes.some((c) => c.element === 'diagram' && c.id === 'title')).toBe(true);
  });

  it('is empty for identical diagrams', () => {
    const d = sample();
    expect(describeChanges(d, d)).toEqual([]);
  });
});
