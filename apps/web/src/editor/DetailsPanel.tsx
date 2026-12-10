import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { Category } from '../lib/repoTypes';
import { useResource } from '../lib/useResource';
import { Button, ErrorText, Field, Input, Select } from '../ui';

export function DetailsPanel({
  diagramId,
  title,
  categoryId,
  editable,
  onRename,
}: {
  diagramId: string;
  title: string;
  categoryId: string | null;
  editable: boolean;
  /** The title is part of the live document, so the editor changes it. */
  onRename: (title: string) => void;
}) {
  const tags = useResource(
    async () => (await api.get<{ tags: string[] }>(`/api/diagrams/${diagramId}/tags`)).tags,
    diagramId,
  );
  const cats = useResource(
    async () => (await api.get<{ categories: Category[] }>('/api/categories')).categories,
    'categories',
  );
  const [name, setName] = useState(title);
  const [category, setCategory] = useState(categoryId ?? '');
  const [tagInput, setTagInput] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [error, setError] = useState('');
  const current = tags.data ?? [];

  async function guarded(action: () => Promise<void>) {
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const saveTags = (next: string[]) =>
    guarded(async () => {
      const res = await api.put<{ tags: string[] }>(`/api/diagrams/${diagramId}/tags`, {
        tags: next,
      });
      tags.setData(res.tags);
    });

  const addTags = () => {
    const entered = tagInput
      .split(/[,\n]/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (entered.length === 0) return;
    setTagInput('');
    void saveTags([...new Set([...current, ...entered])]);
  };

  return (
    <section aria-label="Diagram details" className="space-y-4 p-3 text-sm">
      <h2 className="font-semibold">Details</h2>
      <ErrorText>{error}</ErrorText>
      <Field label="Title">
        <Input
          value={name}
          maxLength={300}
          disabled={!editable}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            const next = name.trim();
            if (editable && next && next !== title) onRename(next);
          }}
        />
      </Field>
      <Field label="Category">
        <Select
          value={category}
          disabled={!editable}
          onChange={(e) => {
            const value = e.target.value;
            setCategory(value);
            void guarded(async () => {
              await api.patch(`/api/diagrams/${diagramId}`, { categoryId: value || null });
              cats.reload();
            });
          }}
        >
          <option value="">No category</option>
          {(cats.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      {editable && (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const value = newCategory.trim();
            if (!value) return;
            void guarded(async () => {
              const res = await api.post<{ category: Category }>('/api/categories', {
                name: value,
              });
              await api.patch(`/api/diagrams/${diagramId}`, { categoryId: res.category.id });
              setCategory(res.category.id);
              setNewCategory('');
              cats.reload();
            });
          }}
        >
          <Field label="New category">
            <Input
              value={newCategory}
              maxLength={80}
              onChange={(e) => setNewCategory(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="secondary" disabled={!newCategory.trim()}>
            Add
          </Button>
        </form>
      )}
      <div>
        <span className="font-medium text-slate-700">Tags</span>
        <ul className="mt-1 flex flex-wrap gap-1" aria-label="Tags">
          {current.length === 0 && <li className="text-xs text-slate-500">No tags</li>}
          {current.map((t) => (
            <li
              key={t}
              className="flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-800"
            >
              {t}
              {editable && (
                <button
                  type="button"
                  aria-label={`Remove tag ${t}`}
                  className="rounded-full px-1 hover:bg-indigo-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  onClick={() => void saveTags(current.filter((x) => x !== t))}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
        {editable && (
          <form
            className="mt-2 flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addTags();
            }}
          >
            <Field label="Add tags" hint="Separate with commas">
              <Input value={tagInput} onChange={(e) => setTagInput(e.target.value)} />
            </Field>
            <Button type="submit" variant="secondary" disabled={!tagInput.trim()}>
              Add
            </Button>
          </form>
        )}
      </div>
    </section>
  );
}
