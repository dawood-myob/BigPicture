import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { DiagramDto, DiagramStatus, Role } from '../lib/types';
import { STATUS_LABEL, STATUS_TONE, statusActions, type StatusAction } from '../lib/workflow';
import { Badge, Button, ErrorText } from '../ui';

interface StatusInfo {
  status: DiagramStatus;
  note: string | null;
  by: string | null;
  at: string | null;
  approvedVersion: number | null;
}

const infoOf = (d: DiagramDto): StatusInfo => ({
  status: d.status,
  note: d.statusNote,
  by: d.statusByName,
  at: d.statusAt,
  approvedVersion: d.approvedVersion,
});

/** Live edits are stored about 1.5 seconds after the last change; wait for them before pinning a version. */
const SETTLE_MS = 1800;
const REFRESH_MS = 15_000;

export function ReviewBar({
  dto,
  role,
  live,
}: {
  dto: DiagramDto;
  role: Role | undefined;
  /** True while edits are stored by the live server. */
  live: boolean;
}) {
  const [info, setInfo] = useState<StatusInfo>(() => infoOf(dto));
  const [pending, setPending] = useState<StatusAction | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Editing an approved diagram sends it back to draft on the server, so keep the badge current.
  const refresh = useCallback(async () => {
    try {
      const latest = (await api.get<{ diagram: DiagramDto }>(`/api/diagrams/${dto.id}`)).diagram;
      if (alive.current) setInfo(infoOf(latest));
    } catch {
      /* the badge simply stays as it was */
    }
  }, [dto.id]);
  useEffect(() => {
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const actions = statusActions(info.status, role);

  async function submit(action: StatusAction) {
    setBusy(true);
    setError('');
    try {
      if (live) await new Promise((r) => setTimeout(r, SETTLE_MS));
      const latest = (await api.get<{ diagram: DiagramDto }>(`/api/diagrams/${dto.id}`)).diagram;
      const res = await api.post<{ diagram: DiagramDto }>(`/api/diagrams/${dto.id}/status`, {
        to: action.to,
        version: latest.version,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      if (!alive.current) return;
      setInfo(infoOf(res.diagram));
      setPending(null);
      setNote('');
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Review status">
      <Badge tone={STATUS_TONE[info.status]}>{STATUS_LABEL[info.status]}</Badge>
      {info.status === 'approved' && info.approvedVersion && (
        <span className="text-xs text-slate-500">v{info.approvedVersion}</span>
      )}
      {info.note && info.by && (
        <span className="max-w-[16rem] truncate text-xs text-slate-500" title={info.note}>
          {info.by}: “{info.note}”
        </span>
      )}
      {!pending &&
        actions.map((a) => (
          <Button
            key={a.to}
            variant={a.tone}
            onClick={() => {
              setPending(a);
              setError('');
            }}
          >
            {a.label}
          </Button>
        ))}
      {pending && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(pending);
          }}
        >
          <label className="sr-only" htmlFor="status-note">
            Note (optional)
          </label>
          <input
            id="status-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            placeholder="Note (optional)"
            className="w-48 rounded-md border border-slate-300 px-2 py-1 text-sm"
          />
          <Button type="submit" disabled={busy} variant={pending.tone}>
            {busy ? 'Working…' : `Confirm: ${pending.label}`}
          </Button>
          <Button variant="ghost" onClick={() => setPending(null)} disabled={busy}>
            Cancel
          </Button>
        </form>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
