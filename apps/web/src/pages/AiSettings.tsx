import { useState } from 'react';
import type {
  AiProviderView,
  AiTestResult,
  AiUsage,
  ModelList,
  SettingField,
} from '../lib/aiTypes';
import { api, errorMessage } from '../lib/api';
import { useResource } from '../lib/useResource';
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select, Spinner } from '../ui';

const LABELS: Record<SettingField, string> = {
  apiKey: 'API key',
  model: 'Model',
  endpoint: 'Endpoint URL',
  deployment: 'Deployment name',
  apiVersion: 'API version',
};

const HINTS: Partial<Record<string, Partial<Record<SettingField, string>>>> = {
  openai: { endpoint: 'Optional: an OpenAI-compatible base URL' },
  copilot: {
    endpoint: 'https://<your-resource>.openai.azure.com',
    deployment: 'The name of your model deployment',
    apiVersion: 'Optional: defaults to 2024-10-21',
  },
  ollama: { endpoint: 'Defaults to http://localhost:11434' },
};

const CUSTOM = '__custom__';

/**
 * A dropdown of the models the provider offers, fetched with the key typed above (or the saved
 * one). The list reloads when the key or endpoint changes, or when Refresh is pressed.
 */
function ModelPicker({
  provider,
  value,
  onChange,
  apiKey,
  endpoint,
  seed,
  onRefresh,
}: {
  provider: AiProviderView;
  value: string;
  onChange: (model: string) => void;
  apiKey: string;
  endpoint: string;
  seed: number;
  onRefresh: () => void;
}) {
  const [custom, setCustom] = useState(false);
  const res = useResource(async () => {
    const body: Record<string, string> = {};
    if (apiKey.trim()) body.apiKey = apiKey.trim();
    if (endpoint.trim()) body.endpoint = endpoint.trim();
    const list = await api.post<ModelList>(`/api/ai/providers/${provider.id}/models`, body);
    return { ...list, seed };
  }, `models-${provider.id}-${seed}`);

  const list = res.data;
  const pending = !res.error && (!list || list.seed !== seed);
  const options = list?.models ?? [];
  const known = options.some((m) => m.id === value);
  const label = provider.id === 'copilot' ? 'Model (for cost estimates)' : 'Model';
  const showText = custom || (!!list && value !== '' && !known && options.length === 0);

  return (
    <div className="flex flex-col gap-1.5 sm:col-span-2">
      <Field label={label}>
        <div className="flex gap-2">
          {showText ? (
            <Input
              value={value}
              onChange={(e) => onChange(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Model id"
              aria-label="Custom model id"
            />
          ) : (
            <Select
              value={value}
              disabled={pending && options.length === 0}
              onChange={(e) => {
                if (e.target.value === CUSTOM) {
                  setCustom(true);
                  onChange('');
                } else {
                  onChange(e.target.value);
                }
              }}
            >
              <option value="">
                {pending && options.length === 0 ? 'Loading models…' : 'Select a model'}
              </option>
              {value !== '' && !known && <option value={value}>{value} (current)</option>}
              {options.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              <option value={CUSTOM}>Other… (type an id)</option>
            </Select>
          )}
          {showText && options.length > 0 && (
            <Button variant="secondary" onClick={() => setCustom(false)}>
              List
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={onRefresh}
            disabled={pending}
            aria-label="Refresh model list"
          >
            {pending ? 'Loading…' : 'Refresh'}
          </Button>
        </div>
      </Field>
      {res.error && <p className="text-xs text-red-600">{res.error}</p>}
      {list && !pending && (
        <p className="text-xs leading-snug text-slate-500">
          {list.source === 'live'
            ? `${options.length} models available from ${provider.label}.`
            : (list.message ?? 'Showing suggested models.')}
        </p>
      )}
      {list && !pending && list.source === 'live' && value !== '' && !known && (
        <p role="alert" className="text-xs leading-snug text-amber-700">
          “{value}” is not offered by {provider.label} for this key any more (it may have been
          retired). Pick a model from the list and save.
        </p>
      )}
      {provider.supportsVision && (
        <p className="text-xs leading-snug text-slate-500">
          Sketch recognition needs a model that can read images.
        </p>
      )}
    </div>
  );
}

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
  const [seed, setSeed] = useState(0);
  const fields = [...provider.required, ...provider.optional];
  const refreshModels = () => setSeed((n) => n + 1);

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
          {fields.map((f) =>
            f === 'model' ? (
              <ModelPicker
                key={f}
                provider={provider}
                value={form.model}
                onChange={(model) => setForm((cur) => ({ ...cur, model }))}
                apiKey={form.apiKey}
                endpoint={form.endpoint}
                seed={seed}
                onRefresh={refreshModels}
              />
            ) : (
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
                  autoComplete={f === 'apiKey' ? 'new-password' : 'off'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={form[f]}
                  onChange={(e) => setForm({ ...form, [f]: e.target.value })}
                  onBlur={
                    f === 'apiKey' || f === 'endpoint'
                      ? (e) => {
                          if (e.target.value.trim() !== '') refreshModels();
                        }
                      : undefined
                  }
                />
              </Field>
            ),
          )}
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
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <PageHeader
        title="AI providers"
        description="BigPicture does not supply AI access. Add your own key for one or more providers; keys are encrypted at rest and never shown again. The default provider is used for sketch recognition, documentation and the design assistant."
      />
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
