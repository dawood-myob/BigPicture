import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { api, errorMessage } from '../lib/api';
import type { AuditEntry, VersionDiff, VersionInfo } from '../lib/repoTypes';
import { canWrite } from '../lib/types';
import { useResource } from '../lib/useResource';
import { describeAudit, describeChange } from '../lib/workflow';
import { Badge, Button, Card, ErrorText, Field, Input, Spinner } from '../ui';

const KIND_LABEL: Record<string, string> = {
  auto: 'Automatic',
  manual: 'Named',
  restore: 'Before restore',
};

function RestorePreview({
  id,
  version,
  current,
}: {
  id: string;
  version: number;
  current: number;
}) {
  const res = useResource(
    () => api.get<VersionDiff>(`/api/diagrams/${id}/versions/${current}/diff?to=${version}`),
    `${id}:${version}:${current}`,
  );
  if (res.error) return <ErrorText>{res.error}</ErrorText>;
  if (!res.data) return <Spinner label="Comparing" />;
  if (res.data.isEmpty)
    return <p className="text-sm text-slate-500">Identical to the current version.</p>;
  return (
    <div>
      <p className="mb-1 text-sm text-slate-600">
        Restoring version {version} would change the current diagram like this:
      </p>
      <ul className="max-h-64 list-disc space-y-0.5 overflow-auto pl-5 text-sm">
        {res.data.changes.map((c) => (
          <li key={`${c.element}:${c.id}:${c.change}`}>{describeChange(c)}</li>
        ))}
      </ul>
    </div>
  );
}

function AuditTrail({ id }: { id: string }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function load(before?: string) {
    setLoading(true);
    setError('');
    try {
      const res = await api.get<{ entries: AuditEntry[]; next: string | null }>(
        `/api/diagrams/${id}/audit?limit=25${before ? `&before=${before}` : ''}`,
      );
      setEntries((prev) => (before && prev ? [...prev, ...res.entries] : res.entries));
      setNext(res.next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card
      title="Audit trail"
      actions={
        !entries && (
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            Show
          </Button>
        )
      }
    >
      <ErrorText>{error}</ErrorText>
      {entries && (
        <>
          <ul className="divide-y divide-slate-100 text-sm">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                <span>
                  <span className="font-medium">{e.userName ?? 'Someone'}</span>{' '}
                  {describeAudit(e.action, e.details)}
                </span>
                <time className="text-xs text-slate-500" dateTime={e.createdAt}>
                  {new Date(e.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
          {entries.length === 0 && <p className="text-sm text-slate-500">Nothing recorded yet.</p>}
          {next && (
            <Button
              className="mt-2"
              variant="secondary"
              onClick={() => void load(next)}
              disabled={loading}
            >
              Load more
            </Button>
          )}
        </>
      )}
    </Card>
  );
}

export function HistoryPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const writable = canWrite(user?.role);
  const res = useResource(
    () => api.get<{ current: number; versions: VersionInfo[] }>(`/api/diagrams/${id}/versions`),
    id,
  );
  const title = useResource(
    async () =>
      (await api.get<{ diagram: { title: string } }>(`/api/diagrams/${id}`)).diagram.title,
    id,
  );
  const [selected, setSelected] = useState<number | null>(null);
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function nameVersion(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/diagrams/${id}/versions`, { label: label.trim() });
      setLabel('');
      res.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function restore(v: VersionInfo) {
    if (
      !window.confirm(`Restore version ${v.version}? The current state is kept as a version first.`)
    )
      return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/diagrams/${id}/versions/${v.version}/restore`);
      navigate(`/diagrams/${id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const versions = res.data?.versions ?? [];
  const current = res.data?.current ?? 0;

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">History: {title.data ?? '…'}</h1>
        <Link
          to={`/diagrams/${id}`}
          className="rounded-md px-3 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          Back to the diagram
        </Link>
      </div>
      <ErrorText>{error || res.error}</ErrorText>
      {writable && (
        <Card title="Save a named version">
          <form onSubmit={nameVersion} className="flex flex-wrap items-end gap-3">
            <Field label="Name" hint="For example “Before the launch review”">
              <Input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </Field>
            <Button type="submit" disabled={busy || !label.trim()}>
              Save version
            </Button>
          </form>
        </Card>
      )}
      <Card title="Versions">
        {res.loading ? (
          <Spinner />
        ) : (
          <ul className="divide-y divide-slate-100">
            {versions.map((v) => (
              <li key={v.version} className="py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">Version {v.version}</span>
                    {v.label && <span>“{v.label}”</span>}
                    <Badge tone="slate">{KIND_LABEL[v.kind] ?? v.kind}</Badge>
                    {v.isCurrent && <Badge tone="indigo">Current</Badge>}
                    {v.approved && <Badge tone="green">Approved</Badge>}
                    <span className="text-xs text-slate-500">
                      {v.authorName ?? 'unknown'} · {new Date(v.createdAt).toLocaleString()}
                    </span>
                  </div>
                  {!v.isCurrent && (
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        aria-expanded={selected === v.version}
                        onClick={() => setSelected(selected === v.version ? null : v.version)}
                      >
                        {selected === v.version ? 'Hide changes' : 'Compare'}
                      </Button>
                      {writable && (
                        <Button variant="secondary" disabled={busy} onClick={() => void restore(v)}>
                          Restore
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                {selected === v.version && !v.isCurrent && (
                  <div className="mt-2 rounded-md bg-slate-50 p-3">
                    <RestorePreview id={id} version={v.version} current={current} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <AuditTrail id={id} />
    </div>
  );
}
