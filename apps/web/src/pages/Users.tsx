import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { CompanyUser, Role } from '../lib/types';
import { useResource } from '../lib/useResource';
import { useAuth } from '../auth';
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select, Spinner } from '../ui';

/** User administration for one company. Used by company admins (own company) and the platform admin (any company). */
export function UserAdmin({ basePath }: { basePath: string }) {
  const { user: me } = useAuth();
  const res = useResource(() => api.get<{ users: CompanyUser[] }>(basePath), basePath);
  const users = res.data?.users ?? null;
  const [actionError, setError] = useState('');
  const error = actionError || res.error;
  const [form, setForm] = useState({
    username: '',
    displayName: '',
    role: 'editor' as Role,
    password: '',
  });

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
      res.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const itemPath = (id: string) =>
    basePath === '/api/users' ? `/api/users/${id}` : `${basePath}/${id}`;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    await run(async () => {
      await api.post(basePath, {
        username: form.username,
        role: form.role,
        password: form.password,
        ...(form.displayName ? { displayName: form.displayName } : {}),
      });
      setForm({ username: '', displayName: '', role: 'editor', password: '' });
    });
  }

  if (!users) return error ? <ErrorText>{error}</ErrorText> : <Spinner />;

  return (
    <div className="space-y-4">
      <ErrorText>{error}</ErrorText>
      <Card title={`Users (${users.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Company users</caption>
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-medium">User</th>
                <th className="py-2 pr-3 font-medium">Role</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b border-slate-100">
                  <td className="py-2 pr-3">
                    <div className="font-medium">{u.displayName}</div>
                    <div className="text-xs text-slate-500">{u.username}</div>
                  </td>
                  <td className="py-2 pr-3">
                    <Select
                      aria-label={`Role for ${u.username}`}
                      value={u.role}
                      disabled={u.id === me?.id}
                      onChange={(e) =>
                        void run(() => api.patch(itemPath(u.id), { role: e.target.value }))
                      }
                    >
                      <option value="admin">admin</option>
                      <option value="editor">editor</option>
                      <option value="viewer">viewer</option>
                    </Select>
                  </td>
                  <td className="py-2 pr-3">
                    {u.disabled ? (
                      <Badge tone="red">disabled</Badge>
                    ) : (
                      <Badge tone="green">active</Badge>
                    )}{' '}
                    {u.mustChangePassword && <Badge tone="amber">must change password</Badge>}{' '}
                    {u.linked && <Badge tone="indigo">linked</Badge>}
                  </td>
                  <td className="space-x-1 whitespace-nowrap py-2">
                    <Button
                      variant="secondary"
                      disabled={u.id === me?.id}
                      onClick={() =>
                        void run(() => api.patch(itemPath(u.id), { disabled: !u.disabled }))
                      }
                    >
                      {u.disabled ? 'Enable' : 'Disable'}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const password = window.prompt(
                          `New temporary password for ${u.username} (min 10 characters)`,
                        );
                        if (password)
                          void run(() =>
                            api.post(`${itemPath(u.id)}/reset-password`, { password }),
                          );
                      }}
                    >
                      Reset password
                    </Button>
                    {basePath === '/api/users' && (
                      <Button
                        variant="ghost"
                        disabled={u.id === me?.id}
                        onClick={() => {
                          if (window.confirm(`Delete ${u.username}? This cannot be undone.`))
                            void run(() => api.del(itemPath(u.id)));
                        }}
                      >
                        Delete
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Add user">
        <form onSubmit={create} className="grid gap-3 sm:grid-cols-2">
          <Field label="Username">
            <Input
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              required
              minLength={3}
            />
          </Field>
          <Field label="Display name">
            <Input
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            />
          </Field>
          <Field label="Role">
            <Select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
            >
              <option value="admin">admin – manages users and settings</option>
              <option value="editor">editor – creates and edits diagrams</option>
              <option value="viewer">viewer – read only</option>
            </Select>
          </Field>
          <Field label="Temporary password" hint="The user must change it at first sign-in.">
            <Input
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              required
              minLength={10}
              autoComplete="new-password"
            />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit">Create user</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export function UsersPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <PageHeader title="Users" description="People in your company and what they can do." />
      <UserAdmin basePath="/api/users" />
    </div>
  );
}
