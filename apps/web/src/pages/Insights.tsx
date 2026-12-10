import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { api, errorMessage } from '../lib/api';
import { Markdown } from '../lib/Markdown';
import {
  canWrite,
  type ChatAction,
  type ChatMessageDto,
  type DiagramDto,
  type DocDetail,
  type DocSummary,
} from '../lib/types';
import { useResource } from '../lib/useResource';
import { Badge, Button, ErrorText, PageHeader, Spinner } from '../ui';

export const ASSISTANT_ACTIONS: { action: ChatAction; label: string }[] = [
  { action: 'explain', label: 'Explain' },
  { action: 'gaps', label: 'Find gaps' },
  { action: 'simplify', label: 'Simplify' },
  { action: 'improve', label: 'Suggest improvements' },
];

export const AI_NOTICE =
  'AI-generated. It only sees this diagram and can be wrong. Check anything important against the diagram.';

function DocsTab({ diagramId, writable }: { diagramId: string; writable: boolean }) {
  const list = useResource(
    () =>
      api.get<{ currentVersion: number; docs: DocSummary[] }>(`/api/diagrams/${diagramId}/docs`),
    `docs:${diagramId}`,
  );
  const [selected, setSelected] = useState<DocDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open(id: string) {
    setError('');
    try {
      setSelected((await api.get<{ doc: DocDetail }>(`/api/diagrams/${diagramId}/docs/${id}`)).doc);
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  async function generate() {
    setBusy(true);
    setError('');
    try {
      const res = await api.post<{ doc: DocDetail }>(`/api/diagrams/${diagramId}/docs`);
      setSelected(res.doc);
      list.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    if (!window.confirm('Delete this document?')) return;
    try {
      await api.del(`/api/diagrams/${diagramId}/docs/${id}`);
      if (selected?.id === id) setSelected(null);
      list.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const docs = list.data?.docs ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <aside className="space-y-3">
        {writable && (
          <Button onClick={() => void generate()} disabled={busy} className="w-full">
            {busy ? 'Generating… (up to a minute)' : 'Generate documentation'}
          </Button>
        )}
        <p className="text-xs text-slate-500">{AI_NOTICE}</p>
        <ErrorText>{error || list.error}</ErrorText>
        {list.loading ? (
          <Spinner />
        ) : docs.length === 0 ? (
          <p className="text-sm text-slate-600">No documentation yet.</p>
        ) : (
          <ul className="space-y-1" aria-label="Generated documents">
            {docs.map((d) => (
              <li key={d.id} className="flex items-start gap-1">
                <button
                  type="button"
                  onClick={() => void open(d.id)}
                  aria-current={selected?.id === d.id}
                  className={`min-w-0 flex-1 rounded-md border p-2 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${selected?.id === d.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                >
                  <span className="block">{new Date(d.createdAt).toLocaleString()}</span>
                  <span className="block text-xs text-slate-500">
                    Diagram v{d.diagramVersion} · {d.model}
                  </span>
                  {d.stale && <Badge tone="amber">Diagram changed since</Badge>}
                </button>
                {writable && (
                  <Button
                    variant="ghost"
                    aria-label={`Delete document from ${new Date(d.createdAt).toLocaleString()}`}
                    onClick={() => void remove(d.id)}
                  >
                    ✕
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </aside>
      <section
        aria-label="Document"
        className="min-w-0 rounded-lg border border-slate-200 bg-white p-4"
      >
        {selected ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {selected.stale && (
                <Badge tone="amber">Out of date: the diagram changed after this was written</Badge>
              )}
              <a
                className="ml-auto text-sm text-indigo-700 underline"
                href={`/api/diagrams/${diagramId}/docs/${selected.id}/download`}
              >
                Download .md
              </a>
            </div>
            <Markdown source={selected.markdown} />
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            Generate documentation or pick one from the list. Every document states which diagram
            version and AI model it came from, and marks guesses as inferred.
          </p>
        )}
      </section>
    </div>
  );
}

function AssistantTab({ diagramId }: { diagramId: string }) {
  const history = useResource(
    () =>
      api.get<{ currentVersion: number; messages: ChatMessageDto[] }>(
        `/api/diagrams/${diagramId}/chat`,
      ),
    `chat:${diagramId}`,
  );
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { setData } = history;

  async function send(body: { message?: string; action?: ChatAction }) {
    setBusy(true);
    setError('');
    try {
      const res = await api.post<{ currentVersion: number; messages: ChatMessageDto[] }>(
        `/api/diagrams/${diagramId}/chat`,
        body,
      );
      setData((prev) => ({
        currentVersion: res.currentVersion,
        messages: [...(prev?.messages ?? []), ...res.messages],
      }));
      setText('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function clear() {
    if (!window.confirm('Clear your conversation about this diagram?')) return;
    try {
      await api.del(`/api/diagrams/${diagramId}/chat`);
      history.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const messages = history.data?.messages ?? [];
  const current = history.data?.currentVersion;
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <p className="text-xs text-slate-500">
        {AI_NOTICE} Your conversation is private to you. The assistant cannot change the diagram.
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick questions">
        {ASSISTANT_ACTIONS.map((a) => (
          <Button
            key={a.action}
            variant="secondary"
            disabled={busy}
            onClick={() => void send({ action: a.action })}
          >
            {a.label}
          </Button>
        ))}
        {messages.length > 0 && (
          <Button variant="ghost" onClick={() => void clear()} className="ml-auto">
            Clear conversation
          </Button>
        )}
      </div>
      <div
        className="min-h-40 space-y-3 rounded-lg border border-slate-200 bg-white p-3"
        role="log"
        aria-live="polite"
        aria-label="Conversation"
      >
        {history.loading && <Spinner />}
        {!history.loading && messages.length === 0 && (
          <p className="text-sm text-slate-600">
            Ask about this diagram, or use a quick question above.
          </p>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={
              m.role === 'user'
                ? 'ml-8 rounded-md bg-indigo-50 p-2'
                : 'mr-8 rounded-md bg-slate-50 p-2'
            }
          >
            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-medium">{m.role === 'user' ? 'You' : 'Assistant'}</span>
              {m.role === 'assistant' && m.model && (
                <span>
                  {m.provider} · {m.model}
                </span>
              )}
              {current !== undefined && m.diagramVersion !== current && (
                <Badge tone="amber">Based on an older version of the diagram</Badge>
              )}
            </div>
            {m.role === 'user' ? (
              <p className="text-sm">{m.content}</p>
            ) : (
              <Markdown source={m.content} />
            )}
          </div>
        ))}
        {busy && (
          <p role="status" className="text-sm text-slate-500">
            The assistant is thinking…
          </p>
        )}
      </div>
      <ErrorText>{error || history.error}</ErrorText>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !busy) void send({ message: text.trim() });
        }}
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          maxLength={4000}
          aria-label="Ask about this diagram"
          placeholder="Ask about this diagram…"
          className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (text.trim() && !busy) void send({ message: text.trim() });
            }
          }}
        />
        <Button type="submit" disabled={busy || !text.trim()}>
          Send
        </Button>
      </form>
    </div>
  );
}

export function InsightsPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const [tab, setTab] = useState<'docs' | 'assistant'>('docs');
  const diagram = useResource(
    async () => (await api.get<{ diagram: DiagramDto }>(`/api/diagrams/${id}`)).diagram,
    `insight-diagram:${id}`,
  );
  const tabs = [
    ['docs', 'Documentation'],
    ['assistant', 'Design assistant'],
  ] as const;
  return (
    <div className="mx-auto max-w-7xl space-y-3 p-4 sm:p-6">
      <div className="space-y-2">
        <Link to={`/diagrams/${id}`} className="text-sm text-indigo-700 hover:underline">
          ← Back to the diagram
        </Link>
        <PageHeader title={diagram.data?.title ?? 'Diagram'} />
      </div>
      <ErrorText>{diagram.error}</ErrorText>
      <div
        role="tablist"
        aria-label="Insights"
        className="flex gap-1 overflow-x-auto border-b border-slate-200"
      >
        {tabs.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            id={`tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`panel-${key}`}
            onClick={() => setTab(key)}
            className={`-mb-px rounded-t-md border px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${tab === key ? 'border-slate-200 border-b-white bg-white font-medium' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'docs' ? (
          <DocsTab diagramId={id} writable={canWrite(user?.role)} />
        ) : (
          <AssistantTab diagramId={id} />
        )}
      </div>
    </div>
  );
}
