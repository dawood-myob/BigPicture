import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { api, errorMessage } from '../lib/api';
import type { LinkedAccount, User } from '../lib/types';
import { useResource } from '../lib/useResource';
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader } from '../ui';

export function PasswordForm({ forced }: { forced?: boolean }) {
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setDone(false);
    if (next !== again) return setError('The new passwords do not match');
    try {
      await api.post('/api/auth/change-password', { currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setAgain('');
      setDone(true);
      await refresh();
      if (forced) navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <ErrorText>{error}</ErrorText>
      {done && (
        <p role="status" className="text-sm text-green-700">
          Password changed.
        </p>
      )}
      <Field label="Current password">
        <Input
          type="password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          autoComplete="current-password"
          required
        />
      </Field>
      <Field label="New password" hint="At least 10 characters.">
        <Input
          type="password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoComplete="new-password"
          required
          minLength={10}
        />
      </Field>
      <Field label="Repeat new password">
        <Input
          type="password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          autoComplete="new-password"
          required
        />
      </Field>
      <Button type="submit">Change password</Button>
    </form>
  );
}

export function ChangePasswordPage() {
  return (
    <main className="mx-auto max-w-sm p-6">
      <Card title="Choose a new password">
        <p className="mb-3 text-sm text-slate-600">
          You must change your password before continuing.
        </p>
        <PasswordForm forced />
      </Card>
    </main>
  );
}

function LinkedAccounts() {
  const { setUser } = useAuth();
  const res = useResource(
    () => api.get<{ accounts: LinkedAccount[] }>('/api/auth/linked'),
    'linked',
  );
  const accounts = res.data?.accounts ?? [];
  const [actionError, setError] = useState('');
  const error = actionError || res.error;
  const [company, setCompany] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  async function link(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      res.setData(
        await api.post<{ accounts: LinkedAccount[] }>('/api/auth/link', {
          company,
          username,
          password,
        }),
      );
      setCompany('');
      setUsername('');
      setPassword('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function unlink() {
    try {
      await api.del('/api/auth/link');
      res.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function switchTo(userId: string) {
    try {
      const sw = await api.post<{ user: User }>('/api/auth/switch', { userId });
      setUser(sw.user);
      window.location.assign('/');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Linked accounts">
      <p className="mb-3 text-sm text-slate-600">
        Link your accounts in other companies to switch between them without signing in again. You
        must prove you own the other account by entering its credentials.
      </p>
      <ErrorText>{error}</ErrorText>
      {accounts.length > 0 && (
        <ul className="mb-3 divide-y divide-slate-100 rounded-md border border-slate-200">
          {accounts.map((a) => (
            <li
              key={a.userId}
              className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <span>
                <strong>{a.companyName}</strong> · {a.username} <Badge>{a.role}</Badge>{' '}
                {a.current && <Badge tone="green">current</Badge>}
              </span>
              {!a.current && (
                <Button variant="secondary" onClick={() => void switchTo(a.userId)}>
                  Switch
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {accounts.length > 0 && (
        <Button variant="ghost" onClick={() => void unlink()} className="mb-3">
          Unlink this account
        </Button>
      )}
      <form onSubmit={link} className="grid gap-3 sm:grid-cols-3">
        <Field label="Company">
          <Input value={company} onChange={(e) => setCompany(e.target.value)} required />
        </Field>
        <Field label="Username">
          <Input value={username} onChange={(e) => setUsername(e.target.value)} required />
        </Field>
        <Field label="Password">
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="off"
          />
        </Field>
        <div className="sm:col-span-3">
          <Button type="submit" variant="secondary">
            Link account
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function AccountPage() {
  const { user } = useAuth();
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
      <PageHeader
        title="My account"
        description="Your sign-in details and linked company accounts."
      />
      <Card title="Profile">
        <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
          <dt className="text-slate-500">Name</dt>
          <dd>{user?.displayName}</dd>
          <dt className="text-slate-500">Username</dt>
          <dd>{user?.username}</dd>
          <dt className="text-slate-500">Company</dt>
          <dd>{user?.companyName ?? 'Platform'}</dd>
          <dt className="text-slate-500">Role</dt>
          <dd>{user?.role}</dd>
        </dl>
      </Card>
      <Card title="Change password">
        <PasswordForm />
      </Card>
      {user?.companyId && <LinkedAccounts />}
    </div>
  );
}
