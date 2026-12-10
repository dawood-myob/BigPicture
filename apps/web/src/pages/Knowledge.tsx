import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import type { KnowledgeGraph } from '../lib/types';
import { useResource } from '../lib/useResource';
import { Badge, EmptyState, ErrorText, PageHeader, Spinner } from '../ui';

export function KnowledgePage() {
  const res = useResource(
    async () => (await api.get<{ graph: KnowledgeGraph }>('/api/knowledge/graph')).graph,
    'knowledge',
  );
  const g = res.data;
  const title = new Map((g?.diagrams ?? []).map((d) => [d.id, d.title]));

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Knowledge map"
        description="Things that appear in more than one diagram, and the diagrams they connect."
      />
      <ErrorText>{res.error}</ErrorText>
      {res.loading && <Spinner />}
      {g && (
        <>
          <p className="rounded-md border-l-4 border-amber-400 bg-amber-50 p-3 text-sm text-slate-800">
            {g.note}
          </p>
          {g.truncated && (
            <p role="status" className="text-sm text-amber-800">
              This list is truncated. Only part of the workspace is shown.
            </p>
          )}
          {g.entities.length === 0 ? (
            <EmptyState title="No shared elements yet">
              When the same element name appears in two or more diagrams it will show up here.
            </EmptyState>
          ) : (
            <section aria-label="Shared elements" className="space-y-3">
              <h2 className="text-lg font-semibold text-slate-900">
                Shared elements ({g.entities.length})
              </h2>
              <ul className="grid gap-3 md:grid-cols-2">
                {g.entities.map((e) => (
                  <li key={e.key} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="break-words font-medium text-slate-900">{e.label}</span>
                      <Badge tone="indigo">{e.diagramCount} diagrams</Badge>
                      {e.types.map((t) => (
                        <Badge key={t}>{t}</Badge>
                      ))}
                    </div>
                    <ul className="mt-2 space-y-1 text-sm">
                      {[...new Set(e.occurrences.map((o) => o.diagramId))].map((did) => (
                        <li key={did}>
                          <Link className="text-indigo-700 hover:underline" to={`/diagrams/${did}`}>
                            {title.get(did) ?? did}
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {e.connectedTo.length > 0 && (
                      <p className="mt-2 text-xs text-slate-500">
                        Often next to: {e.connectedTo.map((c) => c.label).join(', ')}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {g.links.length > 0 && (
            <section aria-label="Connected diagrams" className="space-y-3">
              <h2 className="text-lg font-semibold text-slate-900">Connected diagrams</h2>
              <ul className="space-y-2">
                {g.links.map((l) => (
                  <li
                    key={`${l.a}:${l.b}`}
                    className="rounded-xl border border-slate-200 bg-white p-3 text-sm"
                  >
                    <Link className="text-indigo-700 hover:underline" to={`/diagrams/${l.a}`}>
                      {title.get(l.a) ?? l.a}
                    </Link>
                    <span className="mx-2 text-slate-400">↔</span>
                    <Link className="text-indigo-700 hover:underline" to={`/diagrams/${l.b}`}>
                      {title.get(l.b) ?? l.b}
                    </Link>
                    <span className="ml-2 text-slate-500">
                      share {l.weight} element{l.weight === 1 ? '' : 's'}: {l.shared.join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
