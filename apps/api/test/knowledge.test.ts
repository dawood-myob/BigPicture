import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildKnowledgeGraph,
  normaliseLabel,
  type GraphDiagram,
} from '../src/modules/knowledge/graph.js';
import {
  Client,
  addUser,
  createCompanyWithAdmin,
  makeApp,
  platformClient,
  type TestApp,
} from './helpers.js';

const node = (id: string, label: string, type = 'default') => ({
  id,
  label,
  type,
  position: { x: 0, y: 0 },
});
const diagram = (
  id: string,
  title: string,
  nodes: ReturnType<typeof node>[],
  edges: [string, string][] = [],
): GraphDiagram => ({
  id,
  title,
  kind: 'generic',
  status: 'draft',
  version: 1,
  model: {
    schemaVersion: 1,
    kind: 'generic',
    title,
    nodes: nodes.map((n) => ({ ...n, confidence: 1, source: 'user' as const })),
    edges: edges.map(([s, t], i) => ({
      id: `e${i}`,
      source: s,
      target: t,
      type: 'default',
      directed: true,
      confidence: 1,
    })),
    groups: [],
    ambiguities: [],
  },
});

describe('knowledge graph', () => {
  it('ignores case, spacing and edge punctuation when matching labels', () => {
    expect(normaliseLabel('  Payment   Service. ')).toBe('payment service');
    expect(normaliseLabel('"Orders DB"')).toBe('orders db');
  });

  it('links diagrams that share an element and ignores generic steps', () => {
    const graph = buildKnowledgeGraph([
      diagram(
        'd1',
        'Checkout',
        [node('a', 'Payment Service'), node('b', 'Start', 'start'), node('c', 'Orders DB')],
        [['a', 'c']],
      ),
      diagram('d2', 'Refunds', [
        node('a', 'payment  service'),
        node('b', 'Start', 'start'),
        node('c', 'Mailer'),
      ]),
      diagram('d3', 'Unrelated', [node('a', 'Start'), node('b', 'Yes'), node('c', 'x')]),
    ]);
    expect(graph.entities.map((e) => e.key)).toEqual(['payment service']);
    expect(graph.entities[0]?.diagramCount).toBe(2);
    expect(graph.links).toEqual([{ a: 'd1', b: 'd2', weight: 1, shared: ['Payment Service'] }]);
    expect(graph.diagrams.find((d) => d.id === 'd3')?.sharedEntities).toBe(0);
    expect(graph.note).toMatch(/hints to check, not facts/);
  });

  it('records what shared elements connect to and does not link hubs', () => {
    const graph = buildKnowledgeGraph([
      diagram('d1', 'A', [node('a', 'API'), node('b', 'Cache')], [['a', 'b']]),
      diagram('d2', 'B', [node('a', 'api'), node('b', 'Queue')], [['b', 'a']]),
    ]);
    const api = graph.entities.find((e) => e.key === 'api');
    expect(api?.connectedTo.map((c) => c.label).sort()).toEqual(['Cache', 'Queue']);

    const many = Array.from({ length: 45 }, (_, i) =>
      diagram(`h${i}`, `H${i}`, [node('a', 'Gateway')]),
    );
    const hub = buildKnowledgeGraph(many);
    expect(hub.entities[0]?.diagramCount).toBe(45);
    expect(hub.links).toHaveLength(0);
  });
});

describe('knowledge graph endpoint', () => {
  let t: TestApp;
  let admin: Client;
  let viewer: Client;
  let outsider: Client;

  beforeAll(async () => {
    t = await makeApp();
    const platform = await platformClient(t);
    admin = (await createCompanyWithAdmin(t, platform, 'graphco')).admin;
    viewer = (await addUser(admin, 'graphco', 'gr-viewer', 'viewer')).client;
    outsider = (await createCompanyWithAdmin(t, platform, 'graphother')).admin;
    for (const [title, label] of [
      ['One', 'Billing API'],
      ['Two', 'billing api'],
    ] as const) {
      await admin.post('/api/diagrams', {
        title,
        model: { kind: 'generic', title, nodes: [node('n1', label)], edges: [] },
      });
    }
    await outsider.post('/api/diagrams', {
      title: 'Other',
      model: { kind: 'generic', title: 'Other', nodes: [node('n1', 'Billing API')], edges: [] },
    });
  });
  afterAll(() => t.close());

  it('shows viewers the links inside their own company only', async () => {
    const res = await viewer.get('/api/knowledge/graph');
    expect(res.status).toBe(200);
    const g = res.body.graph;
    expect(g.diagrams).toHaveLength(2);
    expect(g.entities).toHaveLength(1);
    expect(g.entities[0].diagramCount).toBe(2);
    expect(g.links).toHaveLength(1);
    expect(g.links[0].shared.map((s: string) => s.toLowerCase())).toEqual(['billing api']);
  });

  it('needs a signed-in user', async () => {
    const anon = new Client(t.app);
    expect((await anon.get('/api/knowledge/graph')).status).toBe(401);
  });
});
