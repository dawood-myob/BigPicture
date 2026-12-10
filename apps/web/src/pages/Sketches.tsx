import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { canWrite, type SketchStatus, type SketchSummary } from '../lib/types';
import { useResource } from '../lib/useResource';
import { useAuth } from '../auth';
import { Badge, Button, Card, ErrorText, PageHeader, Spinner } from '../ui';

const ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_MB = 10;

const tone: Record<SketchStatus, 'slate' | 'amber' | 'indigo' | 'green' | 'red'> = {
  queued: 'slate',
  processing: 'amber',
  review: 'indigo',
  completed: 'green',
  failed: 'red',
};
const statusText: Record<SketchStatus, string> = {
  queued: 'Waiting',
  processing: 'Analysing',
  review: 'Ready for review',
  completed: 'Diagram created',
  failed: 'Failed',
};

interface AiStatus {
  configured: boolean;
  label: string | null;
  supportsVision: boolean;
}

export function SketchesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const writable = canWrite(user?.role);
  const list = useResource(
    () => api.get<{ sketches: SketchSummary[] }>('/api/sketches'),
    'sketches',
  );
  const ai = useResource(() => api.get<AiStatus>('/api/ai/status'), 'ai-status');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const sketches = list.data?.sketches ?? null;
  const working =
    sketches?.some((s) => s.status === 'queued' || s.status === 'processing') ?? false;
  const { reload } = list;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [working, reload]);

  async function upload(file: File | undefined) {
    if (!file) return;
    setError('');
    if (!ACCEPT.includes(file.type)) {
      setError('Choose a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setError(`That image is larger than ${MAX_MB} MB.`);
      return;
    }
    setBusy(true);
    try {
      const title = file.name.replace(/\.[^.]+$/, '').slice(0, 300) || 'Untitled sketch';
      const res = await api.upload<{ sketch: SketchSummary }>(
        `/api/sketches?title=${encodeURIComponent(title)}`,
        file,
      );
      navigate(`/sketches/${res.sketch.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function remove(s: SketchSummary) {
    if (!window.confirm(`Delete the sketch "${s.title}"?`)) return;
    try {
      await api.del(`/api/sketches/${s.id}`);
      list.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Sketches"
        description="Upload a photo of a whiteboard or a hand-drawn diagram. The AI proposes a diagram and asks you to confirm anything it is unsure about before it is created."
      />
      <ErrorText>{error || list.error}</ErrorText>
      {ai.data && !ai.data.configured && (
        <p
          role="status"
          className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          No AI provider is set up yet.{' '}
          {user?.role === 'admin' ? (
            <Link to="/settings/ai" className="font-medium underline">
              Add one in AI settings
            </Link>
          ) : (
            'Ask an administrator to add one under AI settings.'
          )}
        </p>
      )}
      {ai.data?.configured && !ai.data.supportsVision && (
        <p
          role="status"
          className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          The default provider ({ai.data.label}) cannot read images. Choose a vision-capable
          provider.
        </p>
      )}
      {writable && (
        <Card title="New sketch">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void upload(e.dataTransfer.files[0]);
            }}
            className={`flex flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center text-sm sm:p-10 ${dragging ? 'border-indigo-500 bg-indigo-50' : 'border-slate-300 bg-slate-50/50'}`}
          >
            <p>Drag an image here, or</p>
            <label className="inline-flex min-h-10 cursor-pointer items-center rounded-lg bg-indigo-600 px-4 font-medium text-white shadow-sm focus-within:ring-2 focus-within:ring-indigo-500 focus-within:ring-offset-1 hover:bg-indigo-700">
              {busy ? 'Uploading…' : 'Choose an image'}
              <input
                ref={input}
                type="file"
                accept={ACCEPT.join(',')}
                className="sr-only"
                disabled={busy}
                aria-label="Choose a sketch image"
                onChange={(e) => void upload(e.target.files?.[0])}
              />
            </label>
            <p className="text-xs text-slate-500">PNG, JPEG or WebP, up to {MAX_MB} MB</p>
          </div>
        </Card>
      )}
      {!sketches ? (
        <Spinner />
      ) : sketches.length === 0 ? (
        <p className="text-sm text-slate-500">No sketches yet.</p>
      ) : (
        <ul className="space-y-2">
          {sketches.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3 shadow-sm"
            >
              <div>
                <Link
                  to={`/sketches/${s.id}`}
                  className="font-medium text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  {s.title}
                </Link>
                <p className="text-xs text-slate-500">
                  {s.createdByName ?? 'unknown'} · {new Date(s.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={tone[s.status]}>{statusText[s.status]}</Badge>
                {writable && (
                  <Button
                    variant="ghost"
                    onClick={() => void remove(s)}
                    aria-label={`Delete ${s.title}`}
                  >
                    Delete
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
