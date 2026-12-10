import { describe, expect, it } from 'vitest';
import {
  canRedo,
  canUndo,
  checkpoint,
  commit,
  createHistory,
  redo,
  replace,
  undo,
} from './history';

describe('history', () => {
  it('commits, undoes and redoes', () => {
    let h = createHistory(1);
    h = commit(h, 2);
    h = commit(h, 3);
    expect(h.present).toBe(3);
    h = undo(h);
    expect(h.present).toBe(2);
    expect(canRedo(h)).toBe(true);
    h = redo(h);
    expect(h.present).toBe(3);
    expect(canRedo(h)).toBe(false);
  });

  it('drops the redo stack on a new commit', () => {
    let h = commit(commit(createHistory(1), 2), 3);
    h = undo(h);
    h = commit(h, 9);
    expect(canRedo(h)).toBe(false);
    expect(h.present).toBe(9);
  });

  it('ignores no-op commits and empty undo/redo', () => {
    const h = createHistory('a');
    expect(commit(h, 'a')).toBe(h);
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
    expect(canUndo(h)).toBe(false);
  });

  it('coalesces rapid edits with the same key', () => {
    let h = createHistory('');
    h = commit(h, 'a', { key: 'label', now: 1000 });
    h = commit(h, 'ab', { key: 'label', now: 1200 });
    h = commit(h, 'abc', { key: 'label', now: 1400 });
    expect(h.past).toEqual(['']);
    h = commit(h, 'abcd', { key: 'label', now: 5000 });
    expect(h.past).toEqual(['', 'abc']);
    h = commit(h, 'x', { key: 'other', now: 5100 });
    expect(h.past).toHaveLength(3);
  });

  it('records a drag as one step using checkpoint and replace', () => {
    let h = createHistory(0);
    h = checkpoint(h);
    h = replace(h, 5);
    h = replace(h, 10);
    expect(h.past).toEqual([0]);
    expect(undo(h).present).toBe(0);
  });

  it('caps the history length', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 150; i++) h = commit(h, i);
    expect(h.past.length).toBe(100);
  });
});
