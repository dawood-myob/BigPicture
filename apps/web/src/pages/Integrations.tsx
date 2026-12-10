import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../lib/api';
import {
  EVENT_LABELS,
  type DeliveryDto,
  type IntegrationDto,
  type IntegrationKind,
} from '../lib/publishTypes';
import { useResource } from '../lib/useResource';
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Spinner } from '../ui';

interface Overview {
  kinds: IntegrationKind[];
  events: string[];
  integrations: IntegrationDto[];
}

function Deliveries({ id }: { id: string }) {
  const log = useResource(
    async () =>
      (await api.get<{ deliveries: DeliveryDto[] }>(`/api/integrations/${id}/deliveries`))
        .deliveries,
    id,
  );
  if (log.error) return <ErrorText>{log.error}</ErrorText>;
  if (!log.data) return <Spinner />;
  if (log.data.length === 0) return <p className="text-xs text-slate-500">Nothing sent yet.</p>;
  return (
    <ul aria-label="Recent deliveries" className="space-y-0.5 text-xs">
      {log.data.slice(0, 10).map((d) => (
        <li key={d.id} className="flex flex-wrap gap-2">
          <Badge tone={d.ok ? 'green' : 'red'}>{d.ok ? 'sent' : 'failed'}</Badge>
          <span>{d.event}</span>
          <span className="text-slate-500">
            {d.httpStatus ? `HTTP ${d.httpStatus} · ` : ''}
            {d.error ? `${d.error} · ` : ''}
            {d.durationMs} ms · {new Date(d.createdAt).toLocaleString()}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Administrators connect BigPicture to other systems. Webhooks are the first integration type. */
export function IntegrationsPage() {
  const overview = useResource(() => api.get<Overview>('/api/integrations'), 'integrations');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['diagram.approved']);
  const [error, setError] = useState('');
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);

  async function guarded(action: () => Promise<void>) {
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const create = (e: FormEvent) => {
    e.preventDefault();
    void guarded(async () => {
      const res = await api.post<{ integration: IntegrationDto; secret: string | null }>(
        '/api/integrations',
        { kind: 'webhook', name, config: { url }, events },
      );
      if (res.secret) setSecret({ name: res.integration.name, value: res.secret });
      setName('');
      setUrl('');
      overview.reload();
    });
  };

  const toggleEvent = (ev: string) =>
    setEvents((cur) => (cur.includes(ev) ? cur.filter((x) => x !== ev) : [...cur, ev]));

  const data = overview.data;
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <PageHeader title="Integrations" />
      <p className="text-sm text-slate-600">
        Send events to another system. {data?.kinds[0]?.description}
      </p>
      <ErrorText>{overview.error || error}</ErrorText>

      {secret && (
        <Card title={`Signing secret for “${secret.name}”`}>
          <p className="mb-2 text-sm text-slate-600">
            Shown once. Your receiver uses it to check the <code>X-BigPicture-Signature</code>{' '}
            header: <code>sha256=</code> followed by the HMAC-SHA256 of{' '}
            <code>timestamp + &quot;.&quot; + body</code>, using the{' '}
            <code>X-BigPicture-Timestamp</code> header.
          </p>
          <code className="block break-all rounded bg-slate-100 p-2 text-sm">{secret.value}</code>
          <Button className="mt-2" variant="ghost" onClick={() => setSecret(null)}>
            I have saved it
          </Button>
        </Card>
      )}

      <Card title="Add a webhook">
        <form onSubmit={create} className="space-y-3">
          <Field label="Name">
            <Input value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field
            label="Receiver URL"
            hint="Must be https unless the server operator allows private addresses"
          >
            <Input
              type="url"
              value={url}
              maxLength={500}
              required
              placeholder="https://example.com/bigpicture-hook"
              onChange={(e) => setUrl(e.target.value)}
            />
          </Field>
          <fieldset>
            <legend className="text-sm font-medium text-slate-700">Send when</legend>
            {(data?.events ?? []).map((ev) => (
              <label key={ev} className="mt-1 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={events.includes(ev)}
                  onChange={() => toggleEvent(ev)}
                />
                {EVENT_LABELS[ev] ?? ev}
              </label>
            ))}
          </fieldset>
          <Button type="submit" disabled={!name.trim() || !url.trim() || events.length === 0}>
            Add webhook
          </Button>
        </form>
      </Card>

      <Card title="Connected">
        {overview.loading && <Spinner />}
        <ul className="space-y-3">
          {(data?.integrations ?? []).map((i) => (
            <li key={i.id} className="space-y-1 rounded border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium">{i.name}</span>{' '}
                  <Badge tone={i.enabled ? 'green' : 'slate'}>{i.enabled ? 'on' : 'off'}</Badge>
                  <p className="break-all text-xs text-slate-500">{i.config.url}</p>
                  <p className="text-xs text-slate-500">
                    {i.events.map((e) => EVENT_LABELS[e] ?? e).join(' · ')}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void guarded(async () => {
                        const res = await api.post<{
                          result: { ok: boolean; error?: string; httpStatus?: number };
                        }>(`/api/integrations/${i.id}/test`);
                        setTestResult((cur) => ({
                          ...cur,
                          [i.id]: res.result.ok
                            ? `Test sent (HTTP ${res.result.httpStatus})`
                            : `Test failed: ${res.result.error ?? 'unknown error'}`,
                        }));
                      })
                    }
                  >
                    Send test
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void guarded(async () => {
                        await api.patch(`/api/integrations/${i.id}`, { enabled: !i.enabled });
                        overview.reload();
                      })
                    }
                  >
                    {i.enabled ? 'Turn off' : 'Turn on'}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void guarded(async () => {
                        if (
                          !window.confirm('Create a new signing secret? The old one stops working.')
                        )
                          return;
                        const res = await api.patch<{ secret: string | null }>(
                          `/api/integrations/${i.id}`,
                          { rotateSecret: true },
                        );
                        if (res.secret) setSecret({ name: i.name, value: res.secret });
                      })
                    }
                  >
                    New secret
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      void guarded(async () => {
                        if (!window.confirm(`Remove "${i.name}"?`)) return;
                        await api.del(`/api/integrations/${i.id}`);
                        overview.reload();
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              </div>
              <p role="status" className="text-xs text-slate-600">
                {testResult[i.id] ?? ''}
              </p>
              <Button variant="ghost" onClick={() => setOpen(open === i.id ? null : i.id)}>
                {open === i.id ? 'Hide deliveries' : 'Show deliveries'}
              </Button>
              {open === i.id && <Deliveries id={i.id} />}
            </li>
          ))}
        </ul>
        {data && data.integrations.length === 0 && (
          <p className="text-sm text-slate-500">Nothing connected yet.</p>
        )}
      </Card>
    </div>
  );
}
