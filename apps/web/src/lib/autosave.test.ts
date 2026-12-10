import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { Autosaver, type SaveState } from './autosave';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(save: (v: string, base: number) => Promise<number>, version = 1) {
  const states: SaveState[] = [];
  const saver = new Autosaver<string>({
    save,
    onState: (s) => states.push(s),
    version,
    delayMs: 100,
    retryMs: 500,
  });
  return { saver, states };
}

describe('Autosaver', () => {
  it('debounces and saves only the latest value', async () => {
    const save = vi.fn(async (_v: string, base: number) => base + 1);
    const { saver, states } = setup(save);
    saver.schedule('a');
    saver.schedule('b');
    saver.schedule('c');
    await vi.advanceTimersByTimeAsync(150);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith('c', 1);
    expect(saver.currentVersion).toBe(2);
    expect(states.at(-1)).toBe('saved');
  });

  it('chains saves using the returned version', async () => {
    const save = vi.fn(async (_v: string, base: number) => base + 1);
    const { saver } = setup(save);
    saver.schedule('a');
    await vi.advanceTimersByTimeAsync(150);
    saver.schedule('b');
    await vi.advanceTimersByTimeAsync(150);
    expect(save).toHaveBeenNthCalledWith(2, 'b', 2);
  });

  it('stops on a version conflict', async () => {
    const save = vi.fn(async () => {
      throw new ApiError(409, 'conflict', 'changed elsewhere');
    });
    const { saver, states } = setup(save);
    saver.schedule('a');
    await vi.advanceTimersByTimeAsync(150);
    expect(states.at(-1)).toBe('conflict');
    saver.schedule('b');
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('retries after a failure', async () => {
    let calls = 0;
    const save = vi.fn(async (_v: string, base: number) => {
      calls++;
      if (calls === 1) throw new ApiError(0, 'network', 'offline');
      return base + 1;
    });
    const { saver, states } = setup(save);
    saver.schedule('a');
    await vi.advanceTimersByTimeAsync(150);
    expect(states.at(-1)).toBe('error');
    await vi.advanceTimersByTimeAsync(600);
    expect(save).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toBe('saved');
  });

  it('flush saves immediately', async () => {
    const save = vi.fn(async (_v: string, base: number) => base + 1);
    const { saver } = setup(save);
    saver.schedule('a');
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
