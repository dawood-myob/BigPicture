import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import type { AuditEntry } from '../lib/repoTypes';
import { describeAudit } from '../lib/workflow';
import { Button, Card, ErrorText, Field, Input, PageHeader, Select } from '../ui';

const GROUPS = [
  { value: '', label: 'Everything' },
  { value: 'diagram', label: 'Diagrams' },
  { value: 'diagram.status', label: 'Review status changes' },
  { value: 'comment', label: 'Comments' },
  { value: 'user', label: 'Users' },
  { value: 'auth', label: 'Sign-ins' },
  { value: 'ai', label: 'AI settings and use' },
];

/** Company-wide audit trail for administrators. */
export function AuditLogPage() {
  const [action, setAction] = useState('');
  const [person, setPerson] = useState('');
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (before?: string) => {
      setLoading(true);
      setError('');
      try {
        const query = new URLSearchParams({ limit: '50' });
        if (action) query.set('action', action);
        if (person.trim()) query.set('user', person.trim());
        if (before) query.set('before', before);
        const res = await api.get<{ entries: AuditEntry[]; next: string | null }>(
          `/api/audit?${query}`,
        );
        setEntries((prev) => (before ? [...prev, ...res.entries] : res.entries));
        setNext(res.next);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [action, person],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <PageHeader title="Audit log" description="Who changed what, and when." />
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="What">
            <Select value={action} onChange={(e) => setAction(e.target.value)}>
              {GROUPS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Person" hint="Display name, exact match">
            <Input value={person} onChange={(e) => setPerson(e.target.value)} maxLength={100} />
          </Field>
        </div>
      </Card>
      <ErrorText>{error}</ErrorText>
      <Card>
        <ul className="divide-y divide-slate-100 text-sm">
          {entries.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
              <span>
                <span className="font-medium">{e.userName ?? 'System'}</span>{' '}
                {describeAudit(e.action, e.details)}
                {e.targetType === 'diagram' && e.targetId && e.action !== 'diagram.delete' && (
                  <>
                    {' '}
                    <Link
                      className="text-indigo-700 hover:underline"
                      to={`/diagrams/${e.targetId}`}
                    >
                      open
                    </Link>
                  </>
                )}
              </span>
              <time className="text-xs text-slate-500" dateTime={e.createdAt}>
                {new Date(e.createdAt).toLocaleString()}
              </time>
            </li>
          ))}
        </ul>
        {!loading && entries.length === 0 && (
          <p className="text-sm text-slate-500">No matching entries.</p>
        )}
        {next && (
          <Button
            className="mt-2"
            variant="secondary"
            disabled={loading}
            onClick={() => void load(next)}
          >
            Load more
          </Button>
        )}
      </Card>
    </div>
  );
}
