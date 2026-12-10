import { describe, expect, it } from 'vitest';
import { RecognisedDiagramSchema, recognisedToDiagram } from '@bigpicture/diagram-model';
import {
  applyReviewAction,
  canCreateDiagram,
  describeTarget,
  highlightFor,
  remainingCount,
} from './review';

const diagram = recognisedToDiagram(
  RecognisedDiagramSchema.parse({
    kind: 'flowchart',
    nodes: [
      { key: 'a', label: 'Start', confidence: 0.95 },
      { key: 'b', label: 'Chek', confidence: 0.4 },
      { key: 'c', label: 'End', confidence: 0.95 },
    ],
    edges: [
      { from: 'a', to: 'b', confidence: 0.5 },
      { from: 'b', to: 'c', confidence: 0.95 },
    ],
    groups: [{ key: 'g', label: 'Phase', confidence: 0.3 }],
    ambiguities: [{ about: 'diagram', question: 'Is the flow complete?' }],
  }),
);

const find = (type: string) => diagram.ambiguities.find((a) => a.targetType === type);

describe('review actions', () => {
  it('starts with open questions that block creation', () => {
    expect(remainingCount(diagram)).toBe(4);
    expect(canCreateDiagram(diagram)).toBe(false);
  });

  it('confirms an item as drawn', () => {
    const a = find('node');
    expect(a).toBeDefined();
    const next = applyReviewAction(diagram, a?.id ?? '', { type: 'confirm' });
    expect(remainingCount(next)).toBe(3);
    expect(next.nodes.find((n) => n.label === 'Chek')).toBeDefined();
  });

  it('corrects a node label and records the answer', () => {
    const a = find('node');
    const next = applyReviewAction(diagram, a?.id ?? '', { type: 'relabel', label: ' Check ' });
    expect(next.nodes.map((n) => n.label)).toContain('Check');
    expect(next.ambiguities.find((x) => x.id === a?.id)).toMatchObject({
      resolved: true,
      resolution: 'Corrected to “Check”',
    });
  });

  it('corrects connection and group labels', () => {
    const edge = find('edge');
    const group = find('group');
    let next = applyReviewAction(diagram, edge?.id ?? '', { type: 'relabel', label: 'yes' });
    next = applyReviewAction(next, group?.id ?? '', { type: 'relabel', label: 'Phase 1' });
    expect(next.edges.find((e) => e.id === edge?.targetId)?.label).toBe('yes');
    expect(next.groups[0]?.label).toBe('Phase 1');
  });

  it('ignores an empty correction', () => {
    const a = find('node');
    expect(applyReviewAction(diagram, a?.id ?? '', { type: 'relabel', label: '  ' })).toBe(diagram);
  });

  it('removes a node together with its connections', () => {
    const a = find('node');
    const next = applyReviewAction(diagram, a?.id ?? '', { type: 'remove' });
    expect(next.nodes.map((n) => n.label)).toEqual(['Start', 'End']);
    expect(next.edges).toHaveLength(0);
  });

  it('removes a group but keeps its members', () => {
    const a = find('group');
    const next = applyReviewAction(diagram, a?.id ?? '', { type: 'remove' });
    expect(next.groups).toHaveLength(0);
    expect(next.nodes).toHaveLength(3);
    expect(next.ambiguities.some((x) => x.targetType === 'group')).toBe(false);
  });

  it('cannot remove or relabel a whole-diagram question, only confirm it', () => {
    const a = find('diagram');
    expect(applyReviewAction(diagram, a?.id ?? '', { type: 'remove' })).toBe(diagram);
    expect(applyReviewAction(diagram, a?.id ?? '', { type: 'relabel', label: 'x' })).toBe(diagram);
    expect(remainingCount(applyReviewAction(diagram, a?.id ?? '', { type: 'confirm' }))).toBe(3);
  });

  it('allows creation once everything is answered', () => {
    let next = diagram;
    for (const a of diagram.ambiguities) next = applyReviewAction(next, a.id, { type: 'confirm' });
    expect(canCreateDiagram(next)).toBe(true);
  });

  it('ignores unknown ids', () => {
    expect(applyReviewAction(diagram, 'nope', { type: 'confirm' })).toBe(diagram);
  });
});

describe('describeTarget and highlightFor', () => {
  it('names what a question is about', () => {
    expect(describeTarget(diagram, find('node')!)).toBe('Node “Chek”');
    expect(describeTarget(diagram, find('edge')!)).toBe('Connection “Start” → “Chek”');
    expect(describeTarget(diagram, find('group')!)).toBe('Group “Phase”');
    expect(describeTarget(diagram, find('diagram')!)).toBe('Whole diagram');
  });

  it('selects the flagged element on the canvas', () => {
    const node = find('node');
    expect(highlightFor(node).nodes.has(node?.targetId ?? '')).toBe(true);
    expect(highlightFor(find('edge')).edges.size).toBe(1);
    expect(highlightFor(undefined).nodes.size).toBe(0);
  });
});
