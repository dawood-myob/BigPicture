import type { ReactNode } from 'react';

/** Renders the Markdown subset the app produces (headings, lists, quotes, fenced code, bold, italic, inline code) as React elements. */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|_[^_]+_|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let i = 0;
  const plain = (s: string) => s.replace(/\\([<>*_`#])/g, '$1');
  for (const m of text.matchAll(pattern)) {
    const at = m.index ?? 0;
    if (at > last) out.push(plain(text.slice(last, at)));
    const token = m[0];
    const key = `${keyBase}-${i++}`;
    if (token.startsWith('**'))
      out.push(<strong key={key}>{inline(token.slice(2, -2), key)}</strong>);
    else if (token.startsWith('`'))
      out.push(
        <code key={key} className="rounded bg-slate-100 px-1 text-[0.9em]">
          {token.slice(1, -1)}
        </code>,
      );
    else out.push(<em key={key}>{inline(token.slice(1, -1), key)}</em>);
    last = at + token.length;
  }
  if (last < text.length) out.push(plain(text.slice(last)));
  return out;
}

export function Markdown({ source, className = '' }: { source: string; className?: string }) {
  const blocks: ReactNode[] = [];
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const key = `b${k++}`;
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (!line.trim()) {
      i++;
    } else if (heading) {
      const level = heading[1]?.length ?? 1;
      const cls =
        level === 1
          ? 'mt-2 text-xl font-semibold'
          : level === 2
            ? 'mt-5 border-b border-slate-200 pb-1 text-lg font-semibold'
            : 'mt-3 text-base font-semibold';
      blocks.push(
        <div key={key} role="heading" aria-level={level} className={cls}>
          {inline(heading[2] ?? '', key)}
        </div>,
      );
      i++;
    } else if (/^\s*(`{3,}|~{3,})/.test(line)) {
      const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? '```';
      const code: string[] = [];
      i++;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const close = /^\s*(`{3,}|~{3,})\s*$/.exec(current)?.[1];
        if (close && close[0] === fence[0] && close.length >= fence.length) break;
        code.push(current);
        i++;
      }
      i++;
      blocks.push(
        <pre
          key={key}
          tabIndex={0}
          className="overflow-x-auto rounded-md bg-slate-900 p-3 text-xs leading-relaxed text-slate-100"
        >
          <code>{code.join('\n')}</code>
        </pre>,
      );
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={key} className="ml-5 list-decimal space-y-1">
          {items.map((it, n) => (
            <li key={n}>{inline(it, `${key}-${n}`)}</li>
          ))}
        </ol>,
      );
    } else if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={key} className="ml-5 list-disc space-y-1">
          {items.map((it, n) => (
            <li key={n}>{inline(it, `${key}-${n}`)}</li>
          ))}
        </ul>,
      );
    } else if (/^>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>/.test(lines[i] ?? '')) {
        quote.push((lines[i] ?? '').replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={key}
          className="rounded-md border-l-4 border-amber-400 bg-amber-50 p-3 text-sm text-slate-800"
        >
          {inline(quote.join(' ').trim(), key)}
        </blockquote>,
      );
    } else {
      const para: string[] = [];
      while (
        i < lines.length &&
        (lines[i] ?? '').trim() &&
        !/^(#{1,4}\s|\s*[-*]\s|\s*\d+[.)]\s|\s*(`{3,}|~{3,})|>)/.test(lines[i] ?? '')
      ) {
        para.push(lines[i] ?? '');
        i++;
      }
      blocks.push(<p key={key}>{inline(para.join(' '), key)}</p>);
    }
  }
  return (
    <div className={`space-y-2 text-sm leading-relaxed text-slate-800 ${className}`}>{blocks}</div>
  );
}
