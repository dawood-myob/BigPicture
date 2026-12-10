import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DIAGRAM_KINDS, type DiagramKind } from '@bigpicture/diagram-model';
import { api, errorMessage } from '../lib/api';
import type { Category, DiagramFilter, TagCount } from '../lib/repoTypes';
import { canWrite, type DiagramSummary } from '../lib/types';
import { useResource } from '../lib/useResource';
import { STATUS_LABEL, splitSnippet } from '../lib/workflow';
import { useAuth } from '../auth';
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select, Spinner } from '../ui';
import { ImportCard } from './ImportCard';

const statusTone = { draft: 'slate', in_review: 'amber', approved: 'green' } as const;

function queryOf(f: DiagramFilter): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  if (f.status) p.set('status', f.status);
  if (f.categoryId) p.set('categoryId', f.categoryId);
  if (f.tag) p.set('tag', f.tag);
  return p.toString();
}

function Snippet({ text }: { text: string }) {
  return (
    <p className="mt-1 text-xs text-slate-600">
      {splitSnippet(text).map((part, i) =>
        part.hit ? (
          <mark key={i} className="rounded bg-yellow-100 px-0.5">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </p>
  );
}

export function DiagramListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<DiagramFilter>({
    q: '',
    status: '',
    categoryId: '',
    tag: '',
  });
  // The search box is applied shortly after typing stops.
  const [applied, setApplied] = useState(filter);
  useEffect(() => {
    const timer = setTimeout(() => setApplied(filter), 250);
    return () => clearTimeout(timer);
  }, [filter]);
  const query = queryOf(applied);
  const res = useResource(
    () => api.get<{ diagrams: DiagramSummary[] }>(`/api/diagrams${query ? `?${query}` : ''}`),
    `diagrams:${query}`,
  );
  const categories = useResource(
    async () => (await api.get<{ categories: Category[] }>('/api/categories')).categories,
    'categories',
  );
  const tags = useResource(
    async () => (await api.get<{ tags: TagCount[] }>('/api/tags')).tags,
    'tags',
  );
  const diagrams = res.data?.diagrams ?? null;
  const filtering = query !== '';
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<DiagramKind>('generic');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await api.post<{ diagram: { id: string } }>('/api/diagrams', {
        title: title.trim() || 'Untitled diagram',
        kind,
      });
      navigate(`/diagrams/${res.diagram.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function remove(d: DiagramSummary) {
    if (!window.confirm(`Delete "${d.title}"? This cannot be undone.`)) return;
    try {
      await api.del(`/api/diagrams/${d.id}`);
      res.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const writable = canWrite(user?.role);

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <PageHeader title="Diagrams" description="Create, import and find your diagrams." />
      <ErrorText>{error || res.error}</ErrorText>
      {writable && (
        <Card title="New diagram">
          <form onSubmit={create} className="flex flex-wrap items-end gap-3">
            <Field label="Title">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Untitled diagram"
              />
            </Field>
            <Field label="Type">
              <Select value={kind} onChange={(e) => setKind(e.target.value as DiagramKind)}>
                {DIAGRAM_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit">Create</Button>
          </form>
        </Card>
      )}
      {writable && <ImportCard />}
      <Card title="Find diagrams">
        <div className="flex flex-wrap items-end gap-3" role="search">
          <Field label="Search" hint="Titles, labels, notes and tags">
            <Input
              type="search"
              value={filter.q}
              maxLength={200}
              onChange={(e) => setFilter({ ...filter, q: e.target.value })}
            />
          </Field>
          <Field label="Status">
            <Select
              value={filter.status}
              onChange={(e) =>
                setFilter({ ...filter, status: e.target.value as DiagramFilter['status'] })
              }
            >
              <option value="">Any</option>
              {(Object.keys(STATUS_LABEL) as (keyof typeof STATUS_LABEL)[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Category">
            <Select
              value={filter.categoryId}
              onChange={(e) => setFilter({ ...filter, categoryId: e.target.value })}
            >
              <option value="">Any</option>
              {(categories.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.count})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Tag">
            <Select
              value={filter.tag}
              onChange={(e) => setFilter({ ...filter, tag: e.target.value })}
            >
              <option value="">Any</option>
              {(tags.data ?? []).map((t) => (
                <option key={t.tag} value={t.tag}>
                  {t.tag} ({t.count})
                </option>
              ))}
            </Select>
          </Field>
          {(filter.q || filter.status || filter.categoryId || filter.tag) && (
            <Button
              variant="ghost"
              onClick={() => setFilter({ q: '', status: '', categoryId: '', tag: '' })}
            >
              Clear
            </Button>
          )}
        </div>
      </Card>
      {!diagrams ? (
        <Spinner />
      ) : diagrams.length === 0 ? (
        <p className="text-sm text-slate-500">
          {filtering
            ? 'No diagrams match.'
            : `No diagrams yet.${writable ? ' Create your first one above.' : ''}`}
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {diagrams.map((d) => (
            <li key={d.id} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <Link
                  to={`/diagrams/${d.id}`}
                  className="font-medium text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  {d.title}
                </Link>
                <Badge tone={statusTone[d.status]}>{STATUS_LABEL[d.status]}</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {d.kind} · {d.nodeCount} nodes · v{d.version} · {d.updatedByName ?? 'unknown'} ·{' '}
                {new Date(d.updatedAt).toLocaleString()}
              </p>
              {d.snippet && <Snippet text={d.snippet} />}
              {d.tags.length > 0 && (
                <ul aria-label="Tags" className="mt-2 flex flex-wrap gap-1">
                  {d.tags.map((t) => (
                    <li key={t}>
                      <button
                        type="button"
                        onClick={() => setFilter({ ...filter, tag: t })}
                        className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        {t}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {writable && (
                <Button
                  variant="ghost"
                  className="mt-2"
                  onClick={() => void remove(d)}
                  aria-label={`Delete ${d.title}`}
                >
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
