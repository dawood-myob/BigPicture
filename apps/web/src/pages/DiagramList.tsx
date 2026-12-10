import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DIAGRAM_KINDS, type DiagramKind } from '@bigpicture/diagram-model';
import { api, errorMessage } from '../lib/api';
import { canWrite, type DiagramSummary } from '../lib/types';
import { useResource } from '../lib/useResource';
import { useAuth } from '../auth';
import { Badge, Button, Card, ErrorText, Field, Input, Select, Spinner } from '../ui';
import { ImportCard } from './ImportCard';

const statusTone = { draft: 'slate', in_review: 'amber', approved: 'green' } as const;

export function DiagramListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const res = useResource(
    () => api.get<{ diagrams: DiagramSummary[] }>('/api/diagrams'),
    'diagrams',
  );
  const diagrams = res.data?.diagrams ?? null;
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
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">Diagrams</h1>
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
      {!diagrams ? (
        <Spinner />
      ) : diagrams.length === 0 ? (
        <p className="text-sm text-slate-500">
          No diagrams yet.{writable ? ' Create your first one above.' : ''}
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
                <Badge tone={statusTone[d.status]}>{d.status.replace('_', ' ')}</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {d.kind} · {d.nodeCount} nodes · v{d.version} · {d.updatedByName ?? 'unknown'} ·{' '}
                {new Date(d.updatedAt).toLocaleString()}
              </p>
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
