import { describe, expect, it } from 'vitest';
import { parseDiagram } from './ops.js';
import { RecognisedDiagramSchema, recognisedToDiagram } from './recognition.js';

const raw = {
  kind: 'flowchart',
  title: 'Login flow',
  nodes: [
    { key: 'a', label: 'Start', type: 'start', confidence: 0.95 },
    { key: 'b', label: 'Enter password', confidence: 0.9 },
    { key: 'c', label: 'Chek creds?', type: 'decision', confidence: 0.4 },
  ],
  edges: [
    { from: 'a', to: 'b', confidence: 0.9 },
    { from: 'b', to: 'c', label: 'submit', confidence: 0.55 },
    { from: 'c', to: 'zzz', confidence: 0.9 },
  ],
  ambiguities: [
    { about: 'node', ref: 'c', question: 'Is this "Check creds?"', suggestions: ['Check creds?'] },
    { about: 'node', ref: 'missing', question: 'Unclear box in the corner' },
  ],
};

describe('RecognisedDiagramSchema', () => {
  it('applies defaults and tolerates bad kind or confidence', () => {
    const parsed = RecognisedDiagramSchema.parse({
      kind: 'nonsense',
      nodes: [{ key: 'a', label: '  Hello  ', confidence: 7 }],
    });
    expect(parsed.kind).toBe('generic');
    expect(parsed.nodes[0]).toMatchObject({ label: 'Hello', type: 'default', confidence: 0.5 });
    expect(parsed.edges).toEqual([]);
  });

  it('rejects nodes without a key', () => {
    expect(RecognisedDiagramSchema.safeParse({ nodes: [{ label: 'x' }] }).success).toBe(false);
  });
});

describe('recognisedToDiagram', () => {
  const diagram = recognisedToDiagram(RecognisedDiagramSchema.parse(raw));

  it('produces a valid canonical diagram marked as AI generated', () => {
    expect(parseDiagram(diagram).ok).toBe(true);
    expect(diagram.nodes.every((n) => n.source === 'ai')).toBe(true);
    expect(diagram.nodes).toHaveLength(3);
  });

  it('drops edges that point at unknown nodes', () => {
    expect(diagram.edges).toHaveLength(2);
  });

  it('lays the nodes out so they do not overlap', () => {
    const spots = new Set(diagram.nodes.map((n) => `${n.position.x},${n.position.y}`));
    expect(spots.size).toBe(3);
  });

  it('turns model doubts and low confidence into open ambiguities', () => {
    const open = diagram.ambiguities.filter((a) => !a.resolved);
    const lowNode = diagram.nodes.find((n) => n.label === 'Chek creds?');
    expect(open.some((a) => a.targetId === lowNode?.id)).toBe(true);
    expect(open.some((a) => a.targetType === 'edge')).toBe(true);
    expect(open.some((a) => a.suggestions.includes('Check creds?'))).toBe(true);
  });

  it('keeps unresolvable references as diagram-level questions', () => {
    const orphan = diagram.ambiguities.find((a) => a.question.includes('corner'));
    expect(orphan).toMatchObject({ targetType: 'diagram', resolved: false });
    expect(orphan?.targetId).toBeUndefined();
  });

  it('respects a custom threshold', () => {
    const strict = recognisedToDiagram(RecognisedDiagramSchema.parse(raw), { threshold: 0.99 });
    expect(strict.ambiguities.length).toBeGreaterThan(diagram.ambiguities.length);
  });

  it('maps groups onto nodes', () => {
    const grouped = recognisedToDiagram(
      RecognisedDiagramSchema.parse({
        groups: [{ key: 'g', label: 'Backend', confidence: 0.9 }],
        nodes: [{ key: 'a', label: 'API', group: 'g', confidence: 0.9 }],
      }),
    );
    expect(grouped.groups).toHaveLength(1);
    expect(grouped.nodes[0]?.groupId).toBe(grouped.groups[0]?.id);
  });
});
