import { useState } from 'react';
import type { AiProviderView, AiTestResult, AiUsage, SettingField } from '../lib/aiTypes';
import { api, errorMessage } from '../lib/api';
import { useResource } from '../lib/useResource';
import { Badge, Button, Card, ErrorText, Field, Input, Select, Spinner } from '../ui';

const LABELS: Record<SettingField, string> = {
  apiKey: 'API key',
  model: 'Model',
  endpoint: 'Endpoint URL',
  deployment: 'Deployment name',
  apiVersion: 'API version',
};

const HINTS: Partial<Record<string, Partial<Record<SettingField, string>>>> = {
  openai: { model: 'For example gpt-4o', endpoint: 'Optional: an OpenAI-compatible base URL' },
  anthropic: { model: 'For example claude-sonnet-4-20250514' },
  copilot: {
    endpoint: 'https://<your-resource>.openai.azure.com',
    deployment: 'The name of your model deployment',
    model: 'Optional: the underlying model, used for cost estimates',
    apiVersion: 'Optional: defaults to 2024-10-21',
  },
  ollama: { model: 'For example llava', endpoint: 'Defaults to http://localhost:11434' },
};

type Form = Record<SettingField, string>;

function initialForm(p: AiProviderView): Form {
  return {
    apiKey: '',
    model: p.settings?.model ?? '',
    endpoint: p.settings?.endpoint ?? '',
    deployment: p.settings?.deployment ?? '',
    apiVersion: p.settings?.apiVersion ?? '',
  };
}

function ProviderCard({
  provider,
  onProviders,
}: {
  provider: AiProviderView;
  onProviders: (providers: AiProviderView[]) => void;
}) {
  const [form, setForm] = useState<Form>(() => initialForm(provider));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [test, setTest] = useState<AiTestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = [...provider.required, ...provider.optional];

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const body = () =>
    Object.fromEntries(fields.map((f) => [f, form[f].trim()] as const).filter(([, v]) => v !== ''));

  const save = () =>
    run(async () => {
      const res = await api.put<{ providers: AiProviderView[] }>(
        `/api/ai/providers/${provider.id}`,
        body(),
      );
      onProviders(res.providers);
      setForm((f) => ({ ...f, apiKey: '' }));
      setNotice('Saved.');
    });

  const runTest = () =>
    run(async () => {
      setTest(await api.post<AiTestResult>(`/api/ai/providers/${provider.id}/test`, body()));
    });

  const remove = () =>
    run(async () => {
      const res = await api.del<{ providers: AiProviderView[] }>(
        `/api/ai/providers/${provider.id}`,
      );
      onProviders(res.providers);
      setForm({ apiKey: '', model: '', endpoint: '', deployment: '', apiVersion: '' });
      setTest(null);
    });

  const makeDefault = () =>
    run(async () => {
      const res = await api.put<{ providers: AiProviderView[] }>('/api/ai/default', {
        provider: provider.id,
      });
      onProviders(res.providers);
    });

  return (
    <Card
      title={provider.label}
      actions={
        <span className="flex gap-1">
          {provider.isDefault && <Badge tone="indigo">default</Badge>}
          {provider.configured && <Badge tone="green">configured</Badge>}
          {!provider.implemented && <Badge tone="amber">not implemented yet</Badge>}
        </span>
      }
    >
      <p className="mb-3 text-sm text-slate-600">{provider.description}</p>
      {provider.implemented && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="grid gap-3 sm:grid-cols-2"
        >
          {fields.map((f) => (
            <Field
              key={f}
              label={`${LABELS[f]}${provider.required.includes(f) ? '' : ' (optional)'}`}
              hint={
                f === 'apiKey' && provider.settings?.hasKey
                  ? `Stored key ${provider.settings.keyHint ?? ''}. Leave blank to keep it.`
                  : HINTS[provider.id]?.[f]
              }
            >
              <Input
                type={f === 'apiKey' ? 'password' : 'text'}
                autoComplete="off"
                spellCheck={false}
                value={form[f]}
                onChange={(e) => setForm({ ...form, [f]: e.target.value })}
              />
            </Field>
          ))}
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button type="submit" disabled={busy}>
              Save
            </Button>
            <Button variant="secondary" onClick={() => void runTest()} disabled={busy}>
              Test connection
            </Button>
            {provider.configured && !provider.isDefault && (
              <Button variant="secondary" onClick={() => void makeDefault()} disabled={busy}>
                Make default
              </Button>
            )}
            {provider.configured && (
              <Button variant="ghost" onClick={() => void remove()} disabled={busy}>
                Remove
              </Button>
            )}
            {notice && (
              <span role="status" className="text-sm text-green-700">
                {notice}
              </span>
            )}
          </div>
        </form>
      )}
      <div className="mt-3 space-y-2">
        <ErrorText>{error}</ErrorText>
        {test && (
          <p
            role="status"
            className={`rounded-md border px-3 py-2 text-sm ${test.ok ? 'border-green-200 bg-green-50 text-green-800' : 'border-red-200 bg-red-50 text-red-700'}`}
          >
            {test.ok
              ? `Connected${test.model ? ` (${test.model})` : ''} in ${test.latencyMs} ms.`
              : test.message}
          </p>
        )}
      </div>
    </Card>
  );
}

function UsageCard() {
  const [days, setDays] = useState('30');
  const res = useResource(() => api.get<AiUsage>(`/api/ai/usage?days=${days}`), `usage-${days}`);
  const usage = res.data;
  return (
    <Card
      title="Usage and estimated cost"
      actions={
        <label className="flex items-center gap-2 text-sm">
          <span>Period</span>
          <Select value={days} onChange={(e) => setDays(e.target.value)} className="w-auto">
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
          </Select>
        </label>
      }
    >
      <ErrorText>{res.error}</ErrorText>
      {!usage && !res.error && <Spinner />}
      {usage && (
        <>
          <p className="mb-3 text-sm">
            <strong>{usage.totals.calls}</strong> calls ({usage.totals.failedCalls} failed),{' '}
            <strong>{usage.totals.inputTokens.toLocaleString()}</strong> input and{' '}
            <strong>{usage.totals.outputTokens.toLocaleString()}</strong> output tokens, about{' '}
            <strong>${usage.totals.costUsd.toFixed(4)}</strong>
            {usage.totals.unpricedCalls > 0 && ` (${usage.totals.unpricedCalls} calls not costed)`}.
          </p>
          {usage.items.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-1 pr-3">Provider / model</th>
                    <th className="pr-3">Purpose</th>
                    <th className="pr-3 text-right">Calls</th>
                    <th className="pr-3 text-right">Tokens in / out</th>
                    <th className="text-right">Est. cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usage.items.map((i) => (
                    <tr key={`${i.provider}-${i.model}-${i.purpose}`}>
                      <td className="py-1 pr-3">
                        {i.provider}
                        {i.model ? ` / ${i.model}` : ''}
                      </td>
                      <td className="pr-3">{i.purpose}</td>
                      <td className="pr-3 text-right">{i.calls}</td>
                      <td className="pr-3 text-right">
                        {i.inputTokens.toLocaleString()} / {i.outputTokens.toLocaleString()}
                      </td>
                      <td className="text-right">
                        {i.costUsd === null ? '–' : `$${i.costUsd.toFixed(4)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-xs text-slate-500">{usage.note}</p>
        </>
      )}
    </Card>
  );
}

export function AiSettingsPage() {
  const res = useResource(
    () => api.get<{ providers: AiProviderView[] }>('/api/ai/providers'),
    'ai-providers',
  );
  const providers = res.data?.providers ?? [];
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <h1 className="text-xl font-semibold">AI settings</h1>
      <p className="text-sm text-slate-600">
        BigPicture does not supply AI access. Add your own key for one or more providers; keys are
        encrypted at rest and never shown again. The default provider is used for sketch
        recognition, documentation and the design assistant.
      </p>
      <ErrorText>{res.error}</ErrorText>
      {!res.data && !res.error && <Spinner />}
      {providers.map((p) => (
        <ProviderCard
          key={p.id}
          provider={p}
          onProviders={(next) => res.setData({ providers: next })}
        />
      ))}
      <UsageCard />
    </div>
  );
}
