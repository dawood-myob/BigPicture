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

  it('renders ordered lists', () => {
    const out = html('Steps\n\n1. First\n2. Second\n3) Third');
    expect(out).toContain('<ol');
    expect(out.match(/<li>/g)).toHaveLength(3);
  });

  it('renders fenced code verbatim, including longer fences and markup', () => {
    const out = html(
      '````hcl\nresource "x" "y" {\n  a = "```"\n  b = <script>1</script>\n  # not a heading\n}\n````\n\nAfter',
    );
    expect(out).toContain('<pre');
    expect(out).toContain('# not a heading');
    expect(out).toContain('&lt;script&gt;');
    expect(out).not.toContain('role="heading"');
    expect(out).toContain('<p>After</p>');
    expect(out.match(/<pre/g)).toHaveLength(1);
  });

  it('closes an unterminated fence at the end of the text without hanging', () => {
    const out = html('```\nsome code');
    expect(out).toContain('some code');
  });

  it('keeps paragraphs apart', () => {
    expect(html('One\ntwo\n\nThree').match(/<p>/g)).toHaveLength(2);
  });
});
