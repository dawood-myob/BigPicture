import { describe, expect, it } from 'vitest';
import { analyseDiagram, describeDiagram } from './describe.js';
import {
  DocumentationSchema,
  renderDocumentation,
  sanitizeDocumentation,
  type Documentation,
} from './documentation.js';
import { parseDiagram } from './ops.js';
import type { Diagram } from './schema.js';

function make(input: unknown): Diagram {
  const r = parseDiagram(input);
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.diagram;
}

const flow = make({
  kind: 'flowchart',
  title: 'Order <process>',
  nodes: [
    { id: 'n1', label: 'Start', type: 'start' },
    { id: 'n2', label: 'Check stock', type: 'decision' },
    { id: 'n3', label: 'Ship order', confidence: 0.4 },
    { id: 'n4', label: 'Orphan' },
  ],
  edges: [
    { id: 'e1', source: 'n1', target: 'n2' },
    { id: 'e2', source: 'n2', target: 'n3' },
    { id: 'e3', source: 'n2', target: 'n1' },
  ],
  ambiguities: [{ id: 'a1', targetType: 'node', targetId: 'n3', question: 'Is it "Ship order"?' }],
});

describe('describeDiagram', () => {
  it('lists ids, labels, connections and open questions', () => {
    const { text, truncated } = describeDiagram(flow);
    expect(truncated).toBe(false);
    expect(text).toContain('[n2] "Check stock" (decision)');
    expect(text).toContain('[e2] [n2] "Check stock" -> [n3] "Ship order"');
    expect(text).toContain('confidence 0.40');
    expect(text).toContain('Unconfirmed items');
    expect(text).toContain('[a1]');
  });

  it('neutralises angle brackets so labels cannot close a data block', () => {
    const { text } = describeDiagram(flow);
    expect(text).toContain('Order ‹process›');
    expect(text).not.toContain('<process>');
  });

  it('truncates large diagrams and reports what was left out', () => {
    const big = make({
      title: 'Big',
      nodes: Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, label: `Node number ${i}` })),
      edges: Array.from({ length: 299 }, (_, i) => ({
        id: `e${i}`,
        source: `n${i}`,
        target: `n${i + 1}`,
      })),
    });
    const { text, truncated, omitted } = describeDiagram(big, { maxChars: 4000 });
    expect(truncated).toBe(true);
    expect(omitted.nodes).toBeGreaterThan(0);
    expect(omitted.edges).toBeGreaterThan(0);
    expect(text.length).toBeLessThanOrEqual(4600);
    expect(text).toContain('more nodes omitted');
  });
});

describe('analyseDiagram', () => {
  it('finds structural facts', () => {
    const codes = analyseDiagram(flow).map((o) => `${o.code}:${o.refs.join('+')}`);
    expect(codes).toContain('isolated_node:n4');
    expect(codes).toContain('no_outgoing:n3');
    expect(codes).toContain('low_confidence:n3');
    expect(codes).toContain('unlabelled_decision_branch:n2+e2+e3');
    expect(codes).toContain('open_question:n3');
  });

  it('does not flag start nodes as having nothing leading into them', () => {
    expect(analyseDiagram(flow).some((o) => o.code === 'no_incoming' && o.refs[0] === 'n1')).toBe(
      false,
    );
  });

  it('detects duplicate and empty labels', () => {
    const d = make({
      nodes: [
        { id: 'a', label: 'Same' },
        { id: 'b', label: 'same' },
        { id: 'c', label: '  ' },
      ],
      edges: [
        { id: 'e1', source: 'a', target: 'b' },
        { id: 'e2', source: 'b', target: 'c' },
      ],
    });
    const codes = analyseDiagram(d).map((o) => o.code);
    expect(codes).toContain('duplicate_label');
    expect(codes).toContain('empty_label');
  });

  it('reports an empty diagram', () => {
    expect(analyseDiagram(make({}))[0]?.code).toBe('empty_diagram');
  });
});

const doc: Documentation = DocumentationSchema.parse({
  executiveSummary: 'Orders are checked and shipped.',
  functionalDescription: '# Heading\nStart leads to a stock check <b>bold</b>.',
  assumptions: [
    { text: 'Stock is checked in real time.', basis: 'inferred', refs: ['n2'] },
    { text: 'There is a start step.', basis: 'diagram', refs: ['n1', 'ghost'] },
  ],
  risks: [
    {
      title: 'Dead end',
      description: 'Shipping has no next step.',
      severity: 'high',
      refs: ['n3'],
    },
  ],
  recommendations: [{ title: 'Add an end', description: 'Add a final node.' }],
});

describe('documentation', () => {
  it('defaults unmarked statements to inferred', () => {
    expect(doc.recommendations[0]?.basis).toBe('inferred');
    expect(doc.risks[0]?.basis).toBe('inferred');
  });

  it('rejects empty required text', () => {
    expect(
      DocumentationSchema.safeParse({ executiveSummary: '', functionalDescription: 'x' }).success,
    ).toBe(false);
  });

  it('drops references to elements that do not exist', () => {
    const { doc: clean, droppedRefs } = sanitizeDocumentation(doc, flow);
    expect(droppedRefs).toBe(1);
    expect(clean.assumptions[1]?.refs).toEqual(['n1']);
  });

  it('renders a provenance banner, labels inferences and escapes HTML', () => {
    const md = renderDocumentation(sanitizeDocumentation(doc, flow).doc, flow, {
      diagramVersion: 7,
      provider: 'OpenAI (GPT)',
      model: 'gpt-4o',
      generatedAt: new Date('2026-12-10T10:00:00Z'),
    });
    expect(md).toContain('AI-generated draft');
    expect(md).toContain('version 7');
    expect(md).toContain('gpt-4o');
    expect(md).toContain('2026-12-10');
    expect(md).toContain('Inferred, not confirmed; about “Check stock”');
    expect(md).toContain('Shown in the diagram');
    expect(md).toContain('## Checks computed from the diagram');
    expect(md).toContain('"Orphan" is not connected to anything.');
    expect(md).toContain('\\<b\\>bold');
    expect(md).not.toContain('<b>');
    expect(md).not.toMatch(/^# Heading/m);
    expect(md).toContain('No other documents or data were used.');
  });

  it('warns when the diagram was truncated', () => {
    const md = renderDocumentation(doc, flow, {
      diagramVersion: 1,
      provider: 'p',
      model: 'm',
      generatedAt: new Date(),
      omitted: { nodes: 5, edges: 9 },
    });
    expect(md).toContain('Incomplete input');
  });
});
