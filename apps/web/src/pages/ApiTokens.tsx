import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { api, errorMessage } from '../lib/api';
import { SCOPE_LABELS, describeExpiry, type TokenDto } from '../lib/publishTypes';
import { useResource } from '../lib/useResource';
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select, Spinner } from '../ui';

interface Created {
  id: string;
  secret: string;
  scopes: string[];
}

const EXPIRY = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
  { value: '365', label: '1 year' },
];

/** Personal access tokens for scripts and integrations. The secret is shown once. */
export function ApiTokensPage() {
  const { user } = useAuth();
  const tokens = useResource(
    async () => api.get<{ tokens: TokenDto[]; scopes: string[] }>('/api/tokens'),
    'tokens',
  );
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['diagrams.read']);
  const [expiry, setExpiry] = useState('90');
  const [created, setCreated] = useState<Created | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  // A token can never do more than its creator, so only offer what this role may grant.
  const allowed = (tokens.data?.scopes ?? []).filter(
    (s) => s === 'diagrams.read' || user?.role === 'admin' || user?.role === 'editor',
  );

  async function create(e: FormEvent) {
    e.preventDefault();
    setError('');
    setCopied(false);
    try {
      const res = await api.post<{ token: Created }>('/api/tokens', {
        name,
        scopes,
        expiresInDays: Number(expiry),
      });
      setCreated(res.token);
      setName('');
      tokens.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function revoke(t: TokenDto) {
    if (!window.confirm(`Revoke "${t.name}"? Anything using it will stop working.`)) return;
    setError('');
    try {
      await api.del(`/api/tokens/${t.id}`);
      tokens.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const toggle = (scope: string) =>
    setScopes((cur) => (cur.includes(scope) ? cur.filter((s) => s !== scope) : [...cur, scope]));

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <PageHeader title="API tokens" />
      <p className="text-sm text-slate-600">
        Tokens let scripts and other tools use BigPicture as you, with only the permissions you
        pick. They cannot manage users, settings, sharing or approvals. See the{' '}
        <a className="text-indigo-700 hover:underline" href="/api/docs">
          API documentation
        </a>
        .
      </p>
      <ErrorText>{tokens.error || error}</ErrorText>

      {created && (
        <Card title="Copy your token now">
          <p className="mb-2 text-sm text-slate-600">
            This is the only time it is shown. Store it somewhere safe, such as a secrets manager.
          </p>
          <code
            className="block break-all rounded bg-slate-100 p-2 text-sm"
            data-testid="new-token"
          >
            {created.secret}
          </code>
          <div className="mt-2 flex gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                void navigator.clipboard.writeText(created.secret).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              Copy
            </Button>
            <Button variant="ghost" onClick={() => setCreated(null)}>
              I have saved it
            </Button>
            <span role="status" className="self-center text-xs text-slate-500">
              {copied ? 'Copied' : ''}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Use it as <code>Authorization: Bearer …</code>
          </p>
        </Card>
      )}

      <Card title="Create a token">
        <form onSubmit={(e) => void create(e)} className="space-y-3">
          <Field label="Name" hint="What will use it, for example “Nightly export”">
            <Input value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />
          </Field>
          <fieldset>
            <legend className="text-sm font-medium text-slate-700">Permissions</legend>
            {allowed.map((s) => (
              <label key={s} className="mt-1 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={scopes.includes(s)} onChange={() => toggle(s)} />
                {SCOPE_LABELS[s] ?? s}
              </label>
            ))}
            {scopes.includes('diagrams.write') && (
              <p className="mt-1 text-xs text-amber-700">
                A token that can change diagrams can also start AI features, which use your
                company&apos;s AI key.
              </p>
            )}
          </fieldset>
          <Field label="Expires after">
            <Select value={expiry} onChange={(e) => setExpiry(e.target.value)}>
              {EXPIRY.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" disabled={!name.trim() || scopes.length === 0}>
            Create token
          </Button>
        </form>
      </Card>

      <Card title={user?.role === 'admin' ? 'All tokens in this company' : 'Your tokens'}>
        {tokens.loading && <Spinner />}
        <ul className="divide-y divide-slate-100 text-sm">
          {(tokens.data?.tokens ?? []).map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <span className="font-medium">{t.name}</span>{' '}
                <Badge tone={t.status === 'active' ? 'green' : 'slate'}>{t.status}</Badge>
                <p className="text-xs text-slate-500">
                  <code>{t.prefix}…</code> · {t.scopes.map((s) => SCOPE_LABELS[s] ?? s).join(', ')}{' '}
                  · {describeExpiry(t.expiresAt)}
                  {!t.mine && ` · ${t.ownerName}`}
                  {t.lastUsedAt
                    ? ` · last used ${new Date(t.lastUsedAt).toLocaleString()}`
                    : ' · never used'}
                </p>
              </div>
              {t.status === 'active' && (
                <Button variant="ghost" onClick={() => void revoke(t)}>
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
        {tokens.data && tokens.data.tokens.length === 0 && (
          <p className="text-sm text-slate-500">No tokens yet.</p>
        )}
      </Card>
      <p className="text-xs text-slate-500">
        <Link className="text-indigo-700 hover:underline" to="/account">
          Back to account
        </Link>
      </p>
    </div>
  );
}
