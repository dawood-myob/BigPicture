import { ApiError } from './api';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface AutosaverOptions<T> {
  /** Persists the value and resolves with the new server version. */
  save: (value: T, baseVersion: number) => Promise<number>;
  onState: (state: SaveState, detail?: string) => void;
  version: number;
  delayMs?: number;
  retryMs?: number;
}

/** Debounced, serialised autosave with optimistic-concurrency conflict detection. */
export class Autosaver<T> {
  private version: number;
  private pending: { value: T } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;
  private conflict = false;

  constructor(private readonly opts: AutosaverOptions<T>) {
    this.version = opts.version;
  }

  schedule(value: T): void {
    if (this.stopped || this.conflict) return;
    this.pending = { value };
    this.opts.onState('dirty');
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.opts.delayMs ?? 1500);
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.running) {
      await this.running;
      if (!this.pending) return;
    }
    if (!this.pending || this.stopped || this.conflict) return;
    this.running = this.run().finally(() => {
      this.running = null;
    });
    await this.running;
  }

  private async run(): Promise<void> {
    while (this.pending && !this.stopped) {
      const job = this.pending;
      this.pending = null;
      this.opts.onState('saving');
      try {
        this.version = await this.opts.save(job.value, this.version);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          this.conflict = true;
          this.opts.onState('conflict', error.message);
          return;
        }
        this.pending ??= job;
        this.opts.onState('error', error instanceof Error ? error.message : 'Save failed');
        if (!this.stopped)
          this.timer = setTimeout(() => void this.flush(), this.opts.retryMs ?? 5000);
        return;
      }
      if (!this.pending) this.opts.onState('saved');
    }
  }

  get currentVersion(): number {
    return this.version;
  }

  dispose(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
