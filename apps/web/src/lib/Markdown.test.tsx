import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

const html = (source: string) => renderToString(<Markdown source={source} />);

describe('Markdown', () => {
  it('renders headings, lists, quotes and emphasis', () => {
    const out = html(
      '# Title\n\n> **AI-generated draft.** Review it.\n\n## Risks\n\n- **Dead end** (High): no exit _(Inferred)_\n- Second',
    );
    expect(out).toContain('role="heading" aria-level="1"');
    expect(out).toContain('<blockquote');
    expect(out).toContain('<strong>AI-generated draft.</strong>');
    expect(out).toContain('<em>(Inferred)</em>');
    expect(out.match(/<li>/g)).toHaveLength(2);
  });

  it('never emits raw HTML from the source', () => {
    const out = html('<script>alert(1)</script> and \\<b\\>bold\\</b\\>');
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
    expect(out).toContain('&lt;b&gt;bold&lt;/b&gt;');
  });

  it('keeps paragraphs apart', () => {
    expect(html('One\ntwo\n\nThree').match(/<p>/g)).toHaveLength(2);
  });
});
