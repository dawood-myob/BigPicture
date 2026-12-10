import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { Company } from '../lib/types';
import { useResource } from '../lib/useResource';
import { Badge, Button, Card, ErrorText, Field, Input, Spinner } from '../ui';
import { UserAdmin } from './Users';

export function PlatformPage() {
  const res = useResource(
    () => api.get<{ companies: Company[] }>('/api/platform/companies'),
    'companies',
  );
  const companies = res.data?.companies ?? null;
  const [selected, setSelected] = useState<Company | null>(null);
  const [actionError, setError] = useState('');
  const error = actionError || res.error;
  const [form, setForm] = useState({ name: '', slug: '', adminUsername: '', adminPassword: '' });

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api.post('/api/platform/companies', {
        name: form.name,
        adminUsername: form.adminUsername,
        adminPassword: form.adminPassword,
        ...(form.slug ? { slug: form.slug } : {}),
      });
      setForm({ name: '', slug: '', adminUsername: '', adminPassword: '' });
      res.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggle(c: Company) {
    setError('');
    try {
      await api.patch(`/api/platform/companies/${c.id}`, { disabled: !c.disabled });
      res.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (!companies) return error ? <ErrorText>{error}</ErrorText> : <Spinner />;

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">Platform administration</h1>
      <ErrorText>{error}</ErrorText>
      <Card title="Companies">
        <ul className="divide-y divide-slate-100">
          {companies.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              <span>
                <strong>{c.name}</strong> <span className="text-slate-500">({c.slug})</span>{' '}
                {c.disabled && <Badge tone="red">disabled</Badge>}
                <span className="ml-2 text-xs text-slate-500">
                  {c.userCount} users · {c.diagramCount} diagrams
                </span>
              </span>
              <span className="space-x-1">
                <Button
                  variant="secondary"
                  onClick={() => setSelected(selected?.id === c.id ? null : c)}
                >
                  {selected?.id === c.id ? 'Hide users' : 'Manage users'}
                </Button>
                <Button variant="secondary" onClick={() => void toggle(c)}>
                  {c.disabled ? 'Enable' : 'Disable'}
                </Button>
              </span>
            </li>
          ))}
          {companies.length === 0 && (
            <li className="py-2 text-sm text-slate-500">No companies yet.</li>
          )}
        </ul>
      </Card>
      {selected && (
        <UserAdmin key={selected.id} basePath={`/api/platform/companies/${selected.id}/users`} />
      )}
      <Card title="Create company">
        <form onSubmit={create} className="grid gap-3 sm:grid-cols-2">
          <Field label="Company name">
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </Field>
          <Field
            label="Sign-in name (slug)"
            hint="Lower-case letters, numbers and dashes. Generated from the name when empty."
          >
            <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} />
          </Field>
          <Field label="First admin username">
            <Input
              value={form.adminUsername}
              onChange={(e) => setForm({ ...form, adminUsername: e.target.value })}
              required
              minLength={3}
            />
          </Field>
          <Field label="Temporary password" hint="The admin must change it at first sign-in.">
            <Input
              type="password"
              value={form.adminPassword}
              onChange={(e) => setForm({ ...form, adminPassword: e.target.value })}
              required
              minLength={10}
              autoComplete="new-password"
            />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit">Create company</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
