import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { RecognisedDiagramSchema, recognisedToDiagram } from '@bigpicture/diagram-model';
import { fileName, svgDataUrl } from './lib/download';
import { ExportMenu } from './editor/ExportMenu';
import { ImportCard } from './pages/ImportCard';
import { DiagramPreview, TRANSFORM_TARGETS } from './pages/Transform';

const diagram = recognisedToDiagram(
  RecognisedDiagramSchema.parse({
    title: 'Orders',
    nodes: [
      { key: 'a', label: 'Start', confidence: 0.95 },
      { key: 'b', label: '<img src=x onerror=alert(1)>', confidence: 0.95 },
    ],
    edges: [{ from: 'a', to: 'b', confidence: 0.95 }],
  }),
);

describe('download helpers', () => {
  it('builds safe file names', () => {
    expect(fileName('Order flow: v2 / final!', 'svg')).toBe('order-flow-v2-final.svg');
    expect(fileName('../../etc/passwd', 'md')).toBe('etc-passwd.md');
    expect(fileName('   ', 'png')).toBe('diagram.png');
    expect(fileName('Ünïcode Tïtle', 'pdf')).toBe('unicode-title.pdf');
  });

  it('wraps SVG in a data URL', () => {
    const url = svgDataUrl('<svg a="b"/>');
    expect(url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(url.split(',')[1] ?? '')).toBe('<svg a="b"/>');
  });
});

describe('export, import and convert UI', () => {
  it('renders a collapsed export menu', () => {
    const html = renderToString(<ExportMenu diagram={diagram} diagramId="d1" />);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="menu"');
  });

  it('renders the import form with every supported format', () => {
    const html = renderToString(
      <MemoryRouter>
        <ImportCard />
      </MemoryRouter>,
    );
    expect(html).toContain('Import a diagram');
    expect(html).toContain('Mermaid flowchart');
    expect(html).toContain('PlantUML');
    expect(html).toContain('draw.io');
    expect(html).toContain('disabled');
  });

  it('previews diagrams as an image, never as inline markup', () => {
    const html = renderToString(<DiagramPreview diagram={diagram} label="Preview" />);
    expect(html).toContain('<img');
    expect(html).toContain('data:image/svg+xml');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('<img src=x');
  });

  it('offers the conversions the API supports', () => {
    expect(TRANSFORM_TARGETS.map((t) => t.id)).toEqual(['bpmn', 'c4', 'flowchart']);
    vi.restoreAllMocks();
  });
});
