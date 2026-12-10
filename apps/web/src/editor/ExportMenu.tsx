import { useEffect, useRef, useState } from 'react';
import type { Diagram } from '@bigpicture/diagram-model';
import { EXPORT_FORMATS } from '@bigpicture/exporters';
import { errorMessage } from '../lib/api';
import { exportLocally } from '../lib/download';
import { Button } from '../ui';

/** Export menu. Everything except PDF is produced in the browser from the diagram as it is now. */
export function ExportMenu({ diagram, diagramId }: { diagram: Diagram; diagramId: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  async function pick(id: (typeof EXPORT_FORMATS)[number]['id']) {
    setOpen(false);
    setError('');
    try {
      if (id === 'pdf') {
        window.location.assign(`/api/diagrams/${diagramId}/export?format=pdf`);
      } else {
        await exportLocally(diagram, id);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
      }}
    >
      <Button
        variant="secondary"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        Export ▾
      </Button>
      {open && (
        <ul
          role="menu"
          aria-label="Export formats"
          className="absolute left-0 z-20 mt-1 w-52 rounded-md border border-slate-200 bg-white py-1 shadow-lg"
        >
          {EXPORT_FORMATS.map((f) => (
            <li key={f.id} role="none">
              <button
                role="menuitem"
                type="button"
                className="block w-full px-3 py-1.5 text-left text-sm hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
                onClick={() => void pick(f.id)}
              >
                {f.label}
                {f.id === 'pdf' && (
                  <span className="block text-xs text-slate-500">Saved version</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p
          role="alert"
          className="absolute left-0 top-full z-20 mt-1 w-64 rounded bg-red-50 p-2 text-xs text-red-700"
        >
          {error}
        </p>
      )}
    </div>
  );
}
