import { describe, expect, it } from 'vitest';
import { addEdge, addNode, emptyDiagram, groupNodes } from '@bigpicture/diagram-model';
import { diagramToFlow, groupBoxes } from './flow';

const none = { nodes: new Set<string>(), edges: new Set<string>() };

describe('diagramToFlow', () => {
  it('maps nodes and edges and marks selection', () => {
    let d = emptyDiagram('t');
    d = addNode(d, { id: 'a', label: 'A', position: { x: 10, y: 20 } });
    d = addNode(d, { id: 'b', label: 'B' });
    d = addEdge(d, { id: 'e', source: 'a', target: 'b', label: 'go' });
    const { nodes, edges } = diagramToFlow(d, { nodes: new Set(['a']), edges: new Set(['e']) });
    expect(nodes).toHaveLength(2);
    expect(nodes.find((n) => n.id === 'a')).toMatchObject({
      position: { x: 10, y: 20 },
      selected: true,
    });
    expect(edges[0]).toMatchObject({ id: 'e', label: 'go', selected: true });
    expect(edges[0]?.ariaLabel).toContain('A');
  });

  it('flags low-confidence nodes and unresolved ambiguities', () => {
    let d = emptyDiagram('t');
    d = addNode(d, { id: 'a', label: 'A', confidence: 0.4 });
    d = addNode(d, { id: 'b', label: 'B' });
    d = {
      ...d,
      ambiguities: [
        {
          id: 'q',
          targetType: 'node',
          targetId: 'b',
          question: '?',
          suggestions: [],
          resolved: false,
        },
      ],
    };
    const { nodes } = diagramToFlow(d, none);
    expect((nodes[0]?.data as { ambiguous: boolean }).ambiguous).toBe(true);
    expect((nodes[1]?.data as { ambiguous: boolean }).ambiguous).toBe(true);
  });

  it('renders a group as a box enclosing its members', () => {
    let d = emptyDiagram('t');
    d = addNode(d, { id: 'a', label: 'A', position: { x: 0, y: 0 } });
    d = addNode(d, { id: 'b', label: 'B', position: { x: 300, y: 100 } });
    const { diagram, groupId } = groupNodes(d, ['a', 'b'], 'Team');
    const box = groupBoxes(diagram).get(groupId);
    expect(box).toBeDefined();
    expect(box!.x1).toBeLessThan(0);
    expect(box!.x2).toBeGreaterThan(300 + 170);
    const { nodes } = diagramToFlow(diagram, none);
    expect(nodes.find((n) => n.id === `group:${groupId}`)).toMatchObject({
      type: 'group',
      draggable: false,
    });
  });

  it('skips empty groups', () => {
    const d = {
      ...emptyDiagram('t'),
      groups: [{ id: 'g', label: 'Empty', type: 'group', confidence: 1 }],
    };
    expect(diagramToFlow(d, none).nodes).toHaveLength(0);
  });
});
