import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RecognisedDiagramSchema, recognisedToDiagram } from '@bigpicture/diagram-model';
import { AmbiguityPanel } from './AmbiguityPanel';

const diagram = recognisedToDiagram(
  RecognisedDiagramSchema.parse({
    nodes: [
      { key: 'a', label: 'Start', confidence: 0.95 },
      { key: 'b', label: 'Show eror', confidence: 0.4 },
    ],
    edges: [{ from: 'a', to: 'b', confidence: 0.95 }],
    ambiguities: [
      { about: 'node', ref: 'b', question: 'Is this "Show error"?', suggestions: ['Show error'] },
    ],
  }),
);
const noop = () => undefined;

describe('AmbiguityPanel', () => {
  it('lists open questions with correction controls', () => {
    const html = renderToString(
      <AmbiguityPanel
        diagram={diagram}
        selectedId={null}
        readOnly={false}
        onSelect={noop}
        onAction={noop}
      />,
    );
    expect(html).toContain('To review');
    expect(html).toContain('Is this &quot;Show error&quot;?');
    expect(html).toMatch(/Use .{1,2}(<!-- -->)?Show error(<!-- -->)?.{1,2}</);
    expect(html).toContain('Looks right');
    expect(html).toContain('Remove it');
    expect(html).toContain('aria-label="Correct label for Node “Show eror”"');
  });

  it('is read only for viewers', () => {
    const html = renderToString(
      <AmbiguityPanel
        diagram={diagram}
        selectedId={null}
        readOnly
        onSelect={noop}
        onAction={noop}
      />,
    );
    expect(html).toContain('Is this &quot;Show error&quot;?');
    expect(html).not.toContain('Looks right');
  });

  it('shows when everything is confirmed', () => {
    const done = {
      ...diagram,
      ambiguities: diagram.ambiguities.map((a) => ({ ...a, resolved: true, resolution: 'ok' })),
    };
    const html = renderToString(
      <AmbiguityPanel
        diagram={done}
        selectedId={null}
        readOnly={false}
        onSelect={noop}
        onAction={noop}
      />,
    );
    expect(html).toContain('All confirmed');
    expect(html).toContain('Answered (');
  });
});
