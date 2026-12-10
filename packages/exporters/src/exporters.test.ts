import { describe, expect, it } from 'vitest';
import { parseDiagram, type Diagram } from '@bigpicture/diagram-model';
import {
  ImportError,
  buildScene,
  fromDrawio,
  fromMermaid,
  fromPlantUml,
  toDrawio,
  toMarkdown,
  toMermaid,
  toPlantUml,
  toSvg,
} from './index.js';
import { toPdf } from './pdf.js';

function sample(): Diagram {
  const parsed = parseDiagram({
    title: 'Order flow "v2"',
    kind: 'flowchart',
    description: 'How an order is handled.',
    nodes: [
      { id: 'start', label: 'Start', type: 'terminator', position: { x: 0, y: 0 } },
      {
        id: 'check',
        label: 'Stock available?',
        type: 'decision',
        position: { x: 0, y: 120 },
        groupId: 'g1',
      },
      {
        id: 'pack',
        label: 'Pack <order> & ship',
        type: 'process',
        position: { x: -200, y: 260 },
        groupId: 'g1',
      },
      { id: 'db', label: 'Orders DB', type: 'database', position: { x: 200, y: 260 } },
      { id: 'end', label: 'End', type: 'terminator', position: { x: 0, y: 400 }, confidence: 0.4 },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'check', directed: true },
      { id: 'e2', source: 'check', target: 'pack', label: 'yes', directed: true },
      { id: 'e3', source: 'check', target: 'db', label: 'no', directed: true },
      { id: 'e4', source: 'pack', target: 'end', directed: true },
      { id: 'e5', source: 'db', target: 'end', directed: false },
    ],
    groups: [{ id: 'g1', label: 'Warehouse' }],
    ambiguities: [
      {
        id: 'a1',
        targetType: 'node',
        targetId: 'end',
        question: 'Is this the final step?',
        suggestions: [],
        resolved: false,
      },
    ],
  });
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.diagram;
}

const labels = (d: Diagram) => d.nodes.map((n) => n.label).sort();
const edgeSet = (d: Diagram) => {
  const name = new Map(d.nodes.map((n) => [n.id, n.label]));
  return d.edges
    .map(
      (e) =>
        `${name.get(e.source)}|${e.directed ? '>' : '-'}|${name.get(e.target)}|${e.label ?? ''}`,
    )
    .sort();
};
const groupOf = (d: Diagram) => {
  const g = new Map(d.groups.map((x) => [x.id, x.label]));
  return d.nodes.map((n) => `${n.label}@${n.groupId ? g.get(n.groupId) : ''}`).sort();
};

describe('scene and SVG', () => {
  it('lays every node inside the canvas with group boxes around members', () => {
    const scene = buildScene(sample());
    expect(scene.nodes).toHaveLength(5);
    for (const n of scene.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x + n.w).toBeLessThanOrEqual(scene.width);
    }
    const group = scene.groups[0];
    const members = scene.nodes.filter(
      (n) =>
        ['Stock available?', 'Pack <order> & ship'].includes(n.lines.join(' ')) ||
        n.lines.some((l) => l.startsWith('Stock') || l.startsWith('Pack')),
    );
    expect(group).toBeDefined();
    for (const m of members) {
      expect(m.x).toBeGreaterThanOrEqual(group!.x);
      expect(m.x + m.w).toBeLessThanOrEqual(group!.x + group!.w);
    }
  });

  it('produces well-formed, escaped SVG', () => {
    const svg = toSvg(sample());
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('Pack &lt;order&gt; &amp; ship');
    expect(svg).not.toContain('<order>');
    expect(svg).toContain('stroke-dasharray="6 4"'); // low-confidence node
    expect(svg).toContain('marker-end');
  });

  it('does not allow markup injection through labels', () => {
    const d = sample();
    d.nodes[0]!.label = '</text><script>alert(1)</script>';
    const svg = toSvg(d);
    expect(svg).not.toContain('<script>');
  });

  it('renders an empty diagram', () => {
    const d = sample();
    d.nodes = [];
    d.edges = [];
    d.groups = [];
    expect(toSvg(d)).toContain('<svg');
  });
});

describe('PDF', () => {
  it('produces a PDF document', async () => {
    const pdf = await toPdf(sample());
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(800);
  });
});

describe('Mermaid', () => {
  it('round-trips labels, connections and groups', () => {
    const original = sample();
    const text = toMermaid(original);
    expect(text.startsWith('flowchart TD')).toBe(true);
    const { diagram, warnings } = fromMermaid(text);
    expect(warnings).toEqual([]);
    expect(labels(diagram)).toEqual(labels(original));
    expect(edgeSet(diagram)).toEqual(edgeSet(original));
    expect(groupOf(diagram)).toEqual(groupOf(original));
    expect(diagram.nodes.find((n) => n.label === 'Stock available?')?.type).toBe('decision');
    expect(diagram.nodes.find((n) => n.label === 'Orders DB')?.type).toBe('database');
  });

  it('avoids reserved words as ids', () => {
    expect(toMermaid(sample())).not.toMatch(/^\s+end[[(]/m);
  });

  it('imports hand-written Mermaid', () => {
    const { diagram } = fromMermaid(`graph LR
      %% a comment
      A[Client] -->|HTTPS| B(API)
      B --> C{Cache hit?}
      C -- yes --> D[(Redis)]
      C -->|no| E[(Postgres)]
      subgraph Backend
        B
        C
      end
      A -.-> E`);
    expect(labels(diagram)).toEqual(['API', 'Cache hit?', 'Client', 'Postgres', 'Redis']);
    expect(edgeSet(diagram)).toContain('Client|>|API|HTTPS');
    expect(edgeSet(diagram)).toContain('Cache hit?|>|Redis|yes');
    expect(diagram.groups.map((g) => g.label)).toEqual(['Backend']);
    expect(diagram.nodes.every((n) => Number.isFinite(n.position.x))).toBe(true);
  });

  it('supports chains and open links', () => {
    const { diagram } = fromMermaid('flowchart TD\nA --> B --> C\nC --- D');
    expect(diagram.edges).toHaveLength(3);
    expect(diagram.edges.at(-1)?.directed).toBe(false);
  });

  it('rejects other diagram types and warns on unsupported lines', () => {
    expect(() => fromMermaid('sequenceDiagram\nA->>B: hi')).toThrow(ImportError);
    const r = fromMermaid('flowchart TD\nA --> B\n???');
    expect(r.warnings.length).toBeGreaterThan(0);
    expect(() => fromMermaid('flowchart TD\n')).toThrow(ImportError);
  });

  it('handles quotes and brackets inside labels', () => {
    const { diagram } = fromMermaid(
      'flowchart TD\nA["Array[0] (first)"] --> B["say #quot;hi#quot;"]',
    );
    expect(labels(diagram)).toEqual(['Array[0] (first)', 'say "hi"']);
  });
});

describe('PlantUML', () => {
  it('round-trips labels, connections and groups', () => {
    const original = sample();
    const text = toPlantUml(original);
    expect(text).toContain('@startuml');
    const { diagram, warnings } = fromPlantUml(text);
    expect(warnings).toEqual([]);
    expect(labels(diagram)).toEqual(labels(original));
    expect(edgeSet(diagram)).toEqual(edgeSet(original));
    expect(groupOf(diagram)).toEqual(groupOf(original));
    expect(diagram.title).toBe(`Order flow 'v2'`);
  });

  it('imports hand-written PlantUML', () => {
    const { diagram } = fromPlantUml(`@startuml
      title Shop
      actor Customer
      package "Backend" {
        component "API" as api
        database "DB" as db
      }
      Customer --> api : orders
      api ..> db
      db <-- api : reads
      @enduml`);
    expect(labels(diagram)).toEqual(['API', 'Customer', 'DB']);
    expect(diagram.nodes.find((n) => n.label === 'Customer')?.type).toBe('person');
    expect(edgeSet(diagram)).toContain('Customer|>|API|orders');
    expect(diagram.groups).toHaveLength(1);
  });

  it('rejects text that is not PlantUML', () => {
    expect(() => fromPlantUml('hello')).toThrow(ImportError);
  });
});

describe('draw.io', () => {
  it('round-trips labels, connections, groups, types and positions', () => {
    const original = sample();
    const xml = toDrawio(original);
    expect(xml).toContain('<mxfile');
    const { diagram, warnings } = fromDrawio(xml);
    expect(warnings).toEqual([]);
    expect(labels(diagram)).toEqual(labels(original));
    expect(edgeSet(diagram)).toEqual(edgeSet(original));
    expect(groupOf(diagram)).toEqual(groupOf(original));
    for (const n of original.nodes) {
      const back = diagram.nodes.find((x) => x.label === n.label);
      expect(back?.type).toBe(n.type);
      expect(back?.position).toEqual(n.position);
    }
    expect(diagram.title).toBe('Order flow "v2"');
  });

  it('round-trips nested groups', () => {
    const d = sample();
    d.groups.push({ id: 'outer', label: 'Site', type: 'default', confidence: 1 });
    d.groups.find((g) => g.id === 'g1')!.parentId = 'outer';
    d.nodes.find((n) => n.id === 'db')!.groupId = 'outer';
    const back = fromDrawio(toDrawio(d)).diagram;
    expect(groupOf(back)).toEqual(groupOf(d));
    expect(back.groups.find((g) => g.label === 'Warehouse')?.parentId).toBe(
      back.groups.find((g) => g.label === 'Site')?.id,
    );
    for (const n of d.nodes)
      expect(back.nodes.find((x) => x.label === n.label)?.position).toEqual(n.position);
  });

  it('reads HTML labels and wrapped objects from real draw.io files', () => {
    const xml = `<mxfile><diagram name="Page-1"><mxGraphModel><root>
      <mxCell id="0"/><mxCell id="1" parent="0"/>
      <object label="Web &lt;b&gt;app&lt;/b&gt;&lt;br&gt;v2" id="a"><mxCell style="rounded=1;html=1;" vertex="1" parent="1"><mxGeometry x="10" y="20" width="120" height="60" as="geometry"/></mxCell></object>
      <mxCell id="b" value="Store" style="shape=cylinder3;" vertex="1" parent="1"><mxGeometry x="300" y="20" width="80" height="60" as="geometry"/></mxCell>
      <mxCell id="c" value="reads" style="endArrow=none;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="d" edge="1" parent="1" source="a"><mxGeometry relative="1" as="geometry"/></mxCell>
    </root></mxGraphModel></diagram></mxfile>`;
    const { diagram, warnings } = fromDrawio(xml);
    expect(labels(diagram)).toEqual(['Store', 'Web app v2']);
    expect(diagram.nodes.find((n) => n.label === 'Store')?.type).toBe('database');
    expect(diagram.edges[0]).toMatchObject({ label: 'reads', directed: false });
    expect(warnings.join(' ')).toContain('skipped');
  });

  it('explains compressed files and rejects non-diagram input', () => {
    expect(() =>
      fromDrawio(
        '<mxfile><diagram name="x">7VhNb9s4EP01OjegbMk4NrGbtovdALtANocePaZMSoIlpUt2Ymd+fWdIyvJHnEa</diagram></mxfile>',
      ),
    ).toThrow(/compressed/);
    expect(() => fromDrawio('<html></html>')).toThrow(ImportError);
    expect(() => fromDrawio('not xml at all')).toThrow(ImportError);
  });

  it('does not expand entity declarations', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY a "AAAAAAAAAA"><!ENTITY b "&a;&a;&a;&a;&a;">]>
      <mxfile><diagram name="&b;"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="n" value="&b;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="10" height="10" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;
    const { diagram } = fromDrawio(xml);
    expect(diagram.nodes[0]?.label).toBe('&b;');
  });
});

describe('Markdown', () => {
  it('summarises the diagram and neutralises markup', () => {
    const md = toMarkdown(sample());
    expect(md).toContain('# Order flow "v2"');
    expect(md).toContain('```mermaid');
    expect(md).toContain('| Stock available? | decision | Warehouse |');
    expect(md).toContain('Stock available? → Orders DB (no)');
    expect(md).toContain('Open questions');
    expect(md).toContain('Is this the final step?');
    expect(md).not.toContain('<order>');
  });
});
