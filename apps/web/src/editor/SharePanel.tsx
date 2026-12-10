import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../lib/api';
import { describeExpiry, embedSnippet, shareUrl, type ShareDto } from '../lib/publishTypes';
import { useResource } from '../lib/useResource';
import { Badge, Button, ErrorText, Field, Input, Select } from '../ui';

const EXPIRY = [
  { value: '', label: 'Never' },
  { value: '1', label: '1 day' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
];

/** Administrators create, copy and withdraw read-only links to this diagram. */
export function SharePanel({ diagramId, title }: { diagramId: string; title: string }) {
  const shares = useResource(
    async () => (await api.get<{ shares: ShareDto[] }>(`/api/diagrams/${diagramId}/shares`)).shares,
    diagramId,
  );
  const [access, setAccess] = useState<'public' | 'password'>('public');
  const [password, setPassword] = useState('');
  const [expiry, setExpiry] = useState('30');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const origin = window.location.origin;

  async function create(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api.post(`/api/diagrams/${diagramId}/shares`, {
        access,
        ...(access === 'password' ? { password } : {}),
        ...(expiry ? { expiresInDays: Number(expiry) } : {}),
      });
      setPassword('');
      shares.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function revoke(share: ShareDto) {
    if (!window.confirm('Withdraw this link? Anyone using it will lose access.')) return;
    setError('');
    try {
      await api.del(`/api/diagrams/${diagramId}/shares/${share.id}`);
      shares.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote(`${what} copied`);
    } catch {
      setNote('Copy failed. Select the text and copy it manually.');
    }
  }

  return (
    <section aria-label="Sharing" className="space-y-4 p-3 text-sm">
      <h2 className="font-semibold">Share</h2>
      <p className="text-xs text-slate-600">
        A link gives read-only access to the saved diagram, without signing in. Comments, people and
        history are not included. Anyone who has the link can view it, so treat it like a password.
      </p>
      <ErrorText>{error}</ErrorText>
      <form onSubmit={(e) => void create(e)} className="space-y-3">
        <Field label="Who can open it">
          <Select
            value={access}
            onChange={(e) => setAccess(e.target.value as 'public' | 'password')}
          >
            <option value="public">Anyone with the link</option>
            <option value="password">Anyone with the link and a password</option>
          </Select>
        </Field>
        {access === 'password' && (
          <Field label="Link password" hint="At least 12 characters">
            <Input
              type="password"
              autoComplete="new-password"
              value={password}
              maxLength={200}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}
        <Field label="Expires">
          <Select value={expiry} onChange={(e) => setExpiry(e.target.value)}>
            {EXPIRY.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" disabled={access === 'password' && password.length < 12}>
          Create link
        </Button>
      </form>
      <p role="status" className="min-h-4 text-xs text-slate-500">
        {note}
      </p>
      <ul className="space-y-3" aria-label="Links">
        {(shares.data ?? []).length === 0 && shares.data && (
          <li className="text-xs text-slate-500">No links yet.</li>
        )}
        {(shares.data ?? []).map((s) => {
          const live = s.status === 'active';
          return (
            <li key={s.id} className="space-y-1 rounded border border-slate-200 p-2">
              <div className="flex flex-wrap items-center gap-1">
                <Badge tone={live ? 'green' : 'slate'}>{s.status}</Badge>
                <Badge tone="indigo">{s.access === 'password' ? 'password' : 'public'}</Badge>
                <span className="text-xs text-slate-500">
                  {describeExpiry(s.expiresAt)} · {s.viewCount} views
                </span>
              </div>
              {live && (
                <>
                  <Input
                    readOnly
                    aria-label="Link"
                    value={shareUrl(origin, s.token)}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="secondary"
                      onClick={() => void copy(shareUrl(origin, s.token), 'Link')}
                    >
                      Copy link
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void copy(embedSnippet(origin, s.token, title), 'Embed code')}
                    >
                      Copy embed code
                    </Button>
                    <Button variant="ghost" onClick={() => void revoke(s)}>
                      Withdraw
                    </Button>
                  </div>
                </>
              )}
              <p className="text-xs text-slate-500">
                Created by {s.createdByName ?? 'unknown'} on{' '}
                {new Date(s.createdAt).toLocaleDateString()}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-500">
        To embed, the site that hosts the iframe must be allowed by the administrator of this
        BigPicture server (EMBED_ALLOWED_ORIGINS).
      </p>
    </section>
  );
}
