import { useState } from 'react';
import type { Ambiguity, Diagram } from '@bigpicture/diagram-model';
import { describeTarget, type ReviewAction } from '../lib/review';
import { Badge, Button } from '../ui';

interface Props {
  diagram: Diagram;
  selectedId: string | null;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onAction: (ambiguityId: string, action: ReviewAction) => void;
}

function OpenItem({
  diagram,
  a,
  selected,
  readOnly,
  onSelect,
  onAction,
}: {
  diagram: Diagram;
  a: Ambiguity;
  selected: boolean;
  readOnly: boolean;
  onSelect: () => void;
  onAction: (action: ReviewAction) => void;
}) {
  const [text, setText] = useState('');
  const canEdit = a.targetType !== 'diagram' && Boolean(a.targetId);
  return (
    <li
      className={`space-y-2 rounded-md border p-3 text-sm ${selected ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 bg-white'}`}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {describeTarget(diagram, a)}
        </span>
        <span className="mt-0.5 block font-medium text-slate-900">{a.question}</span>
        {a.reason && <span className="block text-xs text-slate-500">{a.reason}</span>}
      </button>
      {!readOnly && (
        <div className="space-y-2">
          {canEdit && a.suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1" role="group" aria-label="Suggested corrections">
              {a.suggestions.map((s) => (
                <Button
                  key={s}
                  variant="secondary"
                  onClick={() => onAction({ type: 'relabel', label: s })}
                >
                  Use “{s}”
                </Button>
              ))}
            </div>
          )}
          {canEdit && (
            <form
              className="flex gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) onAction({ type: 'relabel', label: text });
              }}
            >
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Correct the label"
                aria-label={`Correct label for ${describeTarget(diagram, a)}`}
                className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <Button type="submit" variant="secondary" disabled={!text.trim()}>
                Apply
              </Button>
            </form>
          )}
          <div className="flex gap-1">
            <Button onClick={() => onAction({ type: 'confirm' })}>Looks right</Button>
            {canEdit && (
              <Button variant="ghost" onClick={() => onAction({ type: 'remove' })}>
                Remove it
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** Lists everything the AI was unsure about and lets the user confirm, correct or remove each item. */
export function AmbiguityPanel({ diagram, selectedId, readOnly, onSelect, onAction }: Props) {
  const open = diagram.ambiguities.filter((a) => !a.resolved);
  const answered = diagram.ambiguities.filter((a) => a.resolved);
  return (
    <section aria-label="Items to review" className="space-y-3">
      <header className="flex items-center justify-between">
        <h2 className="text-base font-semibold">To review</h2>
        <Badge tone={open.length === 0 ? 'green' : 'amber'}>
          {open.length === 0 ? 'All confirmed' : `${open.length} left`}
        </Badge>
      </header>
      {open.length === 0 ? (
        <p className="text-sm text-slate-600">
          Nothing left to confirm. You can create the diagram.
        </p>
      ) : (
        <ul className="space-y-2">
          {open.map((a) => (
            <OpenItem
              key={a.id}
              diagram={diagram}
              a={a}
              selected={selectedId === a.id}
              readOnly={readOnly}
              onSelect={() => onSelect(a.id)}
              onAction={(action) => onAction(a.id, action)}
            />
          ))}
        </ul>
      )}
      {answered.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-slate-600">Answered ({answered.length})</summary>
          <ul className="mt-2 space-y-1">
            {answered.map((a) => (
              <li key={a.id} className="rounded border border-slate-200 bg-slate-50 p-2">
                <span className="block text-slate-800">{a.question}</span>
                <span className="block text-xs text-slate-500">{a.resolution}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
