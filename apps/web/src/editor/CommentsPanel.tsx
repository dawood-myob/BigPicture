import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { CommentDto } from '../lib/repoTypes';
import { useResource } from '../lib/useResource';
import { Badge, Button, ErrorText, Spinner } from '../ui';

export function CommentsPanel({
  diagramId,
  selectedNodeId,
  nodeLabel,
  canComment,
  canModerate,
  onSelectNode,
}: {
  diagramId: string;
  selectedNodeId: string | null;
  nodeLabel: (id: string) => string | undefined;
  canComment: boolean;
  /** Admins may delete anybody's comment. */
  canModerate: boolean;
  onSelectNode: (id: string) => void;
}) {
  const res = useResource(
    async () =>
      (await api.get<{ comments: CommentDto[] }>(`/api/diagrams/${diagramId}/comments`)).comments,
    diagramId,
  );
  const [text, setText] = useState('');
  const [attach, setAttach] = useState(true);
  const [showResolved, setShowResolved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>) {
    setError('');
    setBusy(true);
    try {
      await action();
      res.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    void run(async () => {
      await api.post(`/api/diagrams/${diagramId}/comments`, {
        body: text.trim(),
        ...(attach && selectedNodeId ? { nodeId: selectedNodeId } : {}),
      });
      setText('');
    });
  };

  const comments = res.data ?? [];
  const open = comments.filter((c) => !c.resolved);
  const shown = showResolved ? comments : open;

  return (
    <section aria-label="Comments" className="flex h-full flex-col gap-3 p-3 text-sm">
      <header className="flex items-center justify-between">
        <h2 className="font-semibold">
          Comments <Badge tone={open.length ? 'amber' : 'slate'}>{open.length} open</Badge>
        </h2>
        <label className="flex items-center gap-1 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(e) => setShowResolved(e.target.checked)}
          />
          Show resolved
        </label>
      </header>
      <ErrorText>{error || res.error}</ErrorText>
      {res.loading ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <p className="text-slate-500">No comments yet.</p>
      ) : (
        <ul className="min-h-0 flex-1 space-y-2 overflow-auto">
          {shown.map((c) => {
            const label = c.nodeId ? nodeLabel(c.nodeId) : undefined;
            return (
              <li
                key={c.id}
                className={`rounded-md border p-2 ${c.resolved ? 'border-slate-200 bg-slate-50 text-slate-500' : 'border-slate-300 bg-white'}`}
              >
                <div className="flex items-baseline justify-between gap-2 text-xs text-slate-500">
                  <span className="font-medium text-slate-700">{c.authorName}</span>
                  <time dateTime={c.createdAt}>{new Date(c.createdAt).toLocaleString()}</time>
                </div>
                {c.nodeId && (
                  <button
                    type="button"
                    className="mt-1 rounded bg-indigo-50 px-1.5 py-0.5 text-xs text-indigo-700 hover:bg-indigo-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:text-slate-400"
                    disabled={!label}
                    onClick={() => c.nodeId && onSelectNode(c.nodeId)}
                  >
                    {label ? `On “${label}”` : 'On a removed node'}
                  </button>
                )}
                <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>
                <div className="mt-1 flex items-center gap-2 text-xs">
                  {c.resolved && c.resolvedByName && <span>Resolved by {c.resolvedByName}</span>}
                  {canComment && (
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          api.patch(`/api/diagrams/${diagramId}/comments/${c.id}`, {
                            resolved: !c.resolved,
                          }),
                        )
                      }
                    >
                      {c.resolved ? 'Reopen' : 'Resolve'}
                    </Button>
                  )}
                  {(c.mine || canModerate) && canComment && (
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        void run(() => api.del(`/api/diagrams/${diagramId}/comments/${c.id}`))
                      }
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {canComment ? (
        <form onSubmit={add} className="space-y-2">
          <label className="sr-only" htmlFor="new-comment">
            New comment
          </label>
          <textarea
            id="new-comment"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            rows={3}
            placeholder="Write a comment…"
            className="w-full rounded-md border border-slate-300 px-2 py-1.5"
          />
          {selectedNodeId && (
            <label className="flex items-center gap-1 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={attach}
                onChange={(e) => setAttach(e.target.checked)}
              />
              Attach to “{nodeLabel(selectedNodeId) ?? 'selected node'}”
            </label>
          )}
          <Button type="submit" disabled={busy || !text.trim()}>
            Add comment
          </Button>
        </form>
      ) : (
        <p className="text-xs text-slate-500">You can read comments but not write them.</p>
      )}
    </section>
  );
}
