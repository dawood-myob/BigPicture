import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { api, errorMessage } from '../lib/api';
import { Markdown } from '../lib/Markdown';
import {
  canWrite,
  type ArtefactDetail,
  type ArtefactKind,
  type ArtefactSummary,
  type DiagramDto,
  type DiagramStatus,
} from '../lib/types';
import { useResource } from '../lib/useResource';
import { Badge, Button, ErrorText, PageHeader, Select, Spinner } from '../ui';

export const ARTEFACT_KINDS: { kind: ArtefactKind; label: string; code: boolean }[] = [
  {
    kind: 'requirements',
    label: 'Requirements (epics, stories, acceptance criteria)',
    code: false,
  },
  { kind: 'tests', label: 'Test cases', code: false },
  { kind: 'terraform', label: 'Terraform', code: true },
  { kind: 'kubernetes', label: 'Kubernetes manifests', code: true },
  { kind: 'openapi', label: 'OpenAPI description', code: true },
];

export const DRAFT_NOTICE =
  'AI-generated draft. A person must review it before anyone relies on it. Nothing here is executed, applied or deployed.';

const kindLabel = (k: ArtefactKind) => ARTEFACT_KINDS.find((x) => x.kind === k)?.label ?? k;

export function ArtefactsPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const writable = canWrite(user?.role);
  const [kind, setKind] = useState<ArtefactKind>('requirements');
  const diagram = useResource(
    async () => (await api.get<{ diagram: DiagramDto }>(`/api/diagrams/${id}`)).diagram,
    `artefact-diagram:${id}`,
  );
  const list = useResource(
    () =>
      api.get<{
        currentVersion: number;
        status: DiagramStatus;
        artefacts: ArtefactSummary[];
      }>(`/api/diagrams/${id}/artefacts`),
    `artefacts:${id}`,
  );
  const [selected, setSelected] = useState<ArtefactDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const status = list.data?.status;
  const spec = ARTEFACT_KINDS.find((k) => k.kind === kind);
  const locked = Boolean(spec?.code) && status !== undefined && status !== 'approved';
  const items = (list.data?.artefacts ?? []).filter((a) => a.kind === kind);

  async function open(artefactId: string) {
    setError('');
    try {
      setSelected(
        (await api.get<{ artefact: ArtefactDetail }>(`/api/diagrams/${id}/artefacts/${artefactId}`))
          .artefact,
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  async function generate() {
    setBusy(true);
    setError('');
    try {
      const res = await api.post<{ artefact: ArtefactDetail }>(`/api/diagrams/${id}/artefacts`, {
        kind,
      });
      setSelected(res.artefact);
      list.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function remove(artefactId: string) {
    if (!window.confirm('Delete this draft?')) return;
    try {
      await api.del(`/api/diagrams/${id}/artefacts/${artefactId}`);
      if (selected?.id === artefactId) setSelected(null);
      list.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const base = selected ? `/api/diagrams/${id}/artefacts/${selected.id}/download` : '';
  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      <div className="space-y-2">
        <Link to={`/diagrams/${id}`} className="text-sm text-indigo-700 hover:underline">
          ← Back to the diagram
        </Link>
        <PageHeader
          title={diagram.data?.title ?? 'Diagram'}
          description="Draft requirements, test cases and starter code derived from this diagram. Every result is a draft that needs human review."
        />
      </div>
      <ErrorText>{diagram.error}</ErrorText>
      <p className="rounded-md border-l-4 border-amber-400 bg-amber-50 p-3 text-sm text-slate-800">
        {DRAFT_NOTICE}
      </p>
      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <aside className="space-y-3">
          <label className="block text-sm font-medium text-slate-700" htmlFor="artefact-kind">
            What to generate
          </label>
          <Select
            id="artefact-kind"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ArtefactKind);
              setSelected(null);
            }}
          >
            {ARTEFACT_KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </Select>
          {locked && (
            <p role="note" className="rounded-md bg-slate-100 p-3 text-sm text-slate-700">
              Code can only be generated from an <strong>approved</strong> diagram. This one is{' '}
              <strong>{status?.replace('_', ' ')}</strong>. Ask an admin to approve it first.
            </p>
          )}
          {writable && (
            <Button
              onClick={() => void generate()}
              disabled={busy || locked}
              className="w-full"
              title={locked ? 'The diagram must be approved first' : undefined}
            >
              {busy ? 'Generating… (up to a minute)' : `Generate ${spec?.label.split(' (')[0]}`}
            </Button>
          )}
          <ErrorText>{error || list.error}</ErrorText>
          {list.loading ? (
            <Spinner />
          ) : items.length === 0 ? (
            <p className="text-sm text-slate-600">No drafts of this kind yet.</p>
          ) : (
            <ul className="space-y-1" aria-label="Generated drafts">
              {items.map((a) => (
                <li key={a.id} className="flex items-start gap-1">
                  <button
                    type="button"
                    onClick={() => void open(a.id)}
                    aria-current={selected?.id === a.id}
                    className={`min-w-0 flex-1 rounded-md border p-2 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${selected?.id === a.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                  >
                    <span className="block">{new Date(a.createdAt).toLocaleString()}</span>
                    <span className="block text-xs text-slate-500">
                      Diagram v{a.diagramVersion} · {a.model}
                    </span>
                    {a.stale && <Badge tone="amber">Diagram changed since</Badge>}
                  </button>
                  {writable && (
                    <Button
                      variant="ghost"
                      aria-label={`Delete draft from ${new Date(a.createdAt).toLocaleString()}`}
                      onClick={() => void remove(a.id)}
                    >
                      ✕
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </aside>
        <section
          aria-label="Draft"
          className="min-w-0 rounded-lg border border-slate-200 bg-white p-4"
        >
          {selected ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="indigo">{kindLabel(selected.kind)}</Badge>
                <Badge tone="amber">Draft</Badge>
                {selected.stale && (
                  <Badge tone="amber">
                    Out of date: the diagram changed after this was written
                  </Badge>
                )}
                <a className="ml-auto text-sm text-indigo-700 underline" href={base}>
                  Download .md
                </a>
              </div>
              {selected.warnings.length > 0 && (
                <div role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
                  <p className="font-medium">Automated checks found issues</p>
                  <ul className="ml-5 mt-1 list-disc">
                    {selected.warnings.map((w, n) => (
                      <li key={n}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
              {selected.files.length > 0 && (
                <div className="text-sm">
                  <p className="font-medium text-slate-700">Files</p>
                  <ul className="mt-1 flex flex-wrap gap-2" aria-label="Generated files">
                    {selected.files.map((f, n) => (
                      <li key={f}>
                        <a
                          className="inline-block rounded-md border border-slate-200 px-2 py-1 font-mono text-xs text-indigo-700 hover:bg-slate-50"
                          href={`${base}?file=${n}`}
                        >
                          {f}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Markdown source={selected.markdown} />
            </div>
          ) : (
            <p className="text-sm text-slate-600">
              Choose what to generate or open an earlier draft. Each draft says which diagram
              version and AI model it came from, and marks anything it inferred.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
