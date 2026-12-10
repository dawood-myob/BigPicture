import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IMPORT_FORMATS, type ImportFormat } from '@bigpicture/exporters';
import { api, errorMessage } from '../lib/api';
import { Button, Card, ErrorText, Field, Input, Select } from '../ui';

const MAX_FILE_BYTES = 2_000_000;

export function ImportCard() {
  const navigate = useNavigate();
  const [format, setFormat] = useState<ImportFormat>('mermaid');
  const [content, setContent] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ id: string; warnings: string[] } | null>(null);
  const info = IMPORT_FORMATS.find((f) => f.id === format);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is too large (limit 2 MB)');
      return;
    }
    setError('');
    setContent(await file.text());
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, ''));
    const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    const match = IMPORT_FORMATS.find((f) => f.accept.split(',').includes(ext));
    if (match) setFormat(match.id);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post<{ id: string; warnings: string[] }>('/api/diagrams/import', {
        format,
        content,
        ...(title.trim() ? { title: title.trim() } : {}),
      });
      if (res.warnings.length === 0) navigate(`/diagrams/${res.id}`);
      else setDone(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Import a diagram">
      <form onSubmit={submit} className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Format">
            <Select value={format} onChange={(e) => setFormat(e.target.value as ImportFormat)}>
              {IMPORT_FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="File">
            <input
              type="file"
              accept={info?.accept}
              onChange={(e) => void onFile(e)}
              className="text-sm"
            />
          </Field>
          <Field label="Title (optional)">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        </div>
        <Field label="…or paste the source">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={6}
            spellCheck={false}
            className="w-full rounded-md border border-slate-300 p-2 font-mono text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={busy || content.trim() === ''}>
          {busy ? 'Importing…' : 'Import'}
        </Button>
      </form>
      {done && (
        <div
          role="status"
          className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm"
        >
          <p className="font-medium">Imported, with some parts skipped:</p>
          <ul className="list-disc pl-5">
            {done.warnings.slice(0, 10).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
          <Link
            className="mt-2 inline-block font-medium text-indigo-700 hover:underline"
            to={`/diagrams/${done.id}`}
          >
            Open the diagram
          </Link>
        </div>
      )}
    </Card>
  );
}
