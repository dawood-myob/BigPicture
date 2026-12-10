import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import type { Diagram } from '@bigpicture/diagram-model';
import { buildScene, sceneToSvg } from '@bigpicture/exporters';
import { ApiError, api, errorMessage } from '../lib/api';
import { downloadBlob, fileName, renderPng, svgDataUrl } from '../lib/download';
import { Button, ErrorText, Field, Input, Spinner } from '../ui';

interface Shared {
  title: string;
  kind: string;
  updatedAt: string;
  model: Diagram;
}

type State =
  | { phase: 'loading' }
  | { phase: 'missing' }
  | { phase: 'password'; error: string }
  | { phase: 'ready'; diagram: Shared }
  | { phase: 'error'; message: string };

async function fetchShared(token: string, pw?: string): Promise<State> {
  try {
    const res = await api.post<{ diagram: Shared }>(
      `/api/share/${encodeURIComponent(token)}/open`,
      pw ? { password: pw } : {},
    );
    return { phase: 'ready', diagram: res.diagram };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return { phase: 'missing' };
    if (e instanceof ApiError && e.code === 'password_required')
      return { phase: 'password', error: '' };
    if (e instanceof ApiError && e.code === 'wrong_password')
      return { phase: 'password', error: 'That password is not correct.' };
    if (e instanceof ApiError && e.status === 429) return { phase: 'password', error: e.message };
    return { phase: 'error', message: errorMessage(e) };
  }
}

/** Read-only page for a share link. `embed` strips the chrome so it fits in an iframe. */
export function ShareViewPage({ embed = false }: { embed?: boolean }) {
  const { token = '' } = useParams();
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    let live = true;
    void fetchShared(token).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
      meta.remove();
    };
  }, [token]);

  function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    void fetchShared(token, password).then((next) => {
      setState(next);
      setBusy(false);
    });
  }

  const shell = (children: ReactNode) => (
    <div className={`flex flex-col bg-white text-slate-900 ${embed ? 'h-screen' : 'min-h-screen'}`}>
      {children}
    </div>
  );

  if (state.phase === 'loading') return shell(<Spinner />);
  if (state.phase === 'missing')
    return shell(
      <main className="m-auto max-w-sm p-6 text-center">
        <h1 className="text-lg font-semibold">This link is not available</h1>
        <p className="mt-2 text-sm text-slate-600">
          It may have expired or been withdrawn. Ask the person who shared it for a new one.
        </p>
      </main>,
    );
  if (state.phase === 'error')
    return shell(
      <main className="m-auto max-w-sm p-6">
        <ErrorText>{state.message}</ErrorText>
      </main>,
    );
  if (state.phase === 'password')
    return shell(
      <main className="m-auto w-full max-w-sm p-6">
        <h1 className="mb-3 text-lg font-semibold">Password needed</h1>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Password">
            <Input
              type="password"
              autoComplete="off"
              autoFocus
              value={password}
              maxLength={200}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <ErrorText>{state.error}</ErrorText>
          <Button type="submit" disabled={busy || !password}>
            Open
          </Button>
        </form>
      </main>,
    );

  const { diagram } = state;
  const svg = sceneToSvg(buildScene(diagram.model));
  return shell(
    <>
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2">
        <div>
          <h1 className="text-base font-semibold">{diagram.title}</h1>
          {!embed && (
            <p className="text-xs text-slate-500">
              Shared view, last updated {new Date(diagram.updatedAt).toLocaleString()}
            </p>
          )}
        </div>
        {!embed && (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                downloadBlob(
                  fileName(diagram.title, 'svg'),
                  new Blob([svg], { type: 'image/svg+xml' }),
                )
              }
            >
              Download SVG
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                void renderPng(diagram.model).then((b) =>
                  downloadBlob(fileName(diagram.title, 'png'), b),
                )
              }
            >
              Download PNG
            </Button>
          </div>
        )}
      </header>
      <main className="min-h-0 flex-1 overflow-auto p-3">
        <img
          alt={`Diagram: ${diagram.title}`}
          src={svgDataUrl(svg)}
          className="mx-auto max-h-full max-w-full object-contain"
        />
      </main>
      {!embed && (
        <footer className="border-t border-slate-200 px-4 py-2 text-xs text-slate-500">
          Read-only view made with BigPicture.
        </footer>
      )}
    </>,
  );
}
