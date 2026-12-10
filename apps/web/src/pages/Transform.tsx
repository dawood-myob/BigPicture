import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Diagram } from '@bigpicture/diagram-model';
import { buildScene, sceneToSvg } from '@bigpicture/exporters';
import { api, errorMessage } from '../lib/api';
import { svgDataUrl } from '../lib/download';
import { canWrite, type DiagramDto } from '../lib/types';
import { useResource } from '../lib/useResource';
import { useAuth } from '../auth';
import { Badge, Button, ErrorText, Spinner } from '../ui';

export const TRANSFORM_TARGETS = [
  { id: 'bpmn', label: 'BPMN process', help: 'Events, tasks and gateways for a business process.' },
  {
    id: 'c4',
    label: 'C4 container diagram',
    help: 'People, systems and containers for an architecture.',
  },
  { id: 'flowchart', label: 'Flowchart', help: 'A simple start-to-end flow with decisions.' },
] as const;
type Target = (typeof TRANSFORM_TARGETS)[number]['id'];

interface Proposal {
  target: Target;
  sourceVersion: number;
  provider: string;
  model: string;
  diagram: Diagram;
}

export function DiagramPreview({ diagram, label }: { diagram: Diagram; label: string }) {
  return (
    <img
      alt={label}
      src={svgDataUrl(sceneToSvg(buildScene(diagram)))}
      className="max-h-[28rem] w-full rounded border border-slate-200 bg-white object-contain"
    />
  );
}

export function TransformPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const res = useResource(
    async () => (await api.get<{ diagram: DiagramDto }>(`/api/diagrams/${id}`)).diagram,
    `transform:${id}`,
  );
  const [target, setTarget] = useState<Target>('bpmn');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (res.loading || !res.data) return res.error ? <ErrorText>{res.error}</ErrorText> : <Spinner />;
  const source = res.data;
  const writable = canWrite(user?.role);

  async function propose() {
    setBusy(true);
    setError('');
    setProposal(null);
    try {
      setProposal(
        (await api.post<{ proposal: Proposal }>(`/api/diagrams/${id}/transform`, { target }))
          .proposal,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!proposal) return;
    setBusy(true);
    setError('');
    try {
      const created = await api.post<{ diagram: { id: string } }>('/api/diagrams', {
        title: proposal.diagram.title,
        kind: proposal.diagram.kind,
        model: proposal.diagram,
        origin: 'ai',
      });
      navigate(`/diagrams/${created.diagram.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const open = proposal?.diagram.ambiguities.filter((a) => !a.resolved) ?? [];
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link to={`/diagrams/${source.id}`} className="text-sm text-indigo-700 hover:underline">
          ← Back to editor
        </Link>
        <h1 className="text-xl font-semibold">Convert “{source.title}”</h1>
      </div>
      <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        The conversion is done by an AI model and is only a proposal. Nothing is saved until you
        review it and choose “Create diagram”. Your original diagram is never changed.
      </p>
      <fieldset className="flex flex-wrap items-center gap-4" disabled={!writable || busy}>
        <legend className="sr-only">Target diagram type</legend>
        {TRANSFORM_TARGETS.map((t) => (
          <label key={t.id} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="target"
              checked={target === t.id}
              onChange={() => setTarget(t.id)}
              className="mt-1"
            />
            <span>
              <span className="font-medium">{t.label}</span>
              <span className="block text-xs text-slate-500">{t.help}</span>
            </span>
          </label>
        ))}
        <Button onClick={() => void propose()} disabled={!writable || busy}>
          {busy && !proposal ? 'Converting…' : 'Propose conversion'}
        </Button>
      </fieldset>
      {!writable && (
        <p className="text-sm text-slate-500">You need edit access to convert diagrams.</p>
      )}
      <ErrorText>{error}</ErrorText>
      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label="Original">
          <h2 className="mb-1 text-sm font-semibold text-slate-700">
            Original <Badge tone="slate">{source.kind}</Badge>
          </h2>
          <DiagramPreview diagram={source.model} label={`Original diagram: ${source.title}`} />
        </section>
        <section aria-label="Proposal">
          <h2 className="mb-1 text-sm font-semibold text-slate-700">
            Proposal {proposal && <Badge tone="amber">AI draft · {proposal.diagram.kind}</Badge>}
          </h2>
          {proposal ? (
            <>
              <DiagramPreview
                diagram={proposal.diagram}
                label={`Proposed diagram: ${proposal.diagram.title}`}
              />
              <p className="mt-1 text-xs text-slate-500">
                {proposal.diagram.nodes.length} elements, {proposal.diagram.edges.length}{' '}
                connections · made by {proposal.provider} ({proposal.model}) from version{' '}
                {proposal.sourceVersion}
              </p>
            </>
          ) : (
            <p className="rounded border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              The proposed diagram appears here.
            </p>
          )}
        </section>
      </div>
      {proposal && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-700">Things to check ({open.length})</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {open.map((a) => (
              <li key={a.id}>{a.question}</li>
            ))}
          </ul>
          <p className="text-xs text-slate-500">
            These stay on the new diagram as open questions so you can resolve them in the editor.
          </p>
          <Button onClick={() => void create()} disabled={busy}>
            Create diagram
          </Button>
        </section>
      )}
    </div>
  );
}
