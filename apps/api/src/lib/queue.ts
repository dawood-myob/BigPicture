import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { AppConfig } from '../config.js';

export interface Job {
  type: string;
  id: string;
}

export type JobHandler = (job: Job) => Promise<void>;

/** Background work. The handler must never throw for expected failures; it records them itself. */
export interface JobQueue {
  readonly kind: 'inline' | 'bullmq';
  enqueue(job: Job): Promise<void>;
  /** Begins processing. Called once at startup, after the handler's dependencies exist. */
  start(handler: JobHandler): void;
  /** Resolves when nothing is waiting or running (used by tests and graceful shutdown). */
  idle(): Promise<void>;
  close(): Promise<void>;
}

/** In-process queue for single-node deployments, development and tests. */
export class InlineQueue implements JobQueue {
  readonly kind = 'inline';
  private readonly waiting: Job[] = [];
  private running = 0;
  private handler: JobHandler | undefined;
  private closed = false;
  private waiters: (() => void)[] = [];

  constructor(
    private readonly concurrency = 2,
    private readonly onError: (job: Job, err: unknown) => void = () => undefined,
  ) {}

  enqueue(job: Job): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.waiting.push(job);
    this.pump();
    return Promise.resolve();
  }

  start(handler: JobHandler): void {
    this.handler = handler;
    this.pump();
  }

  private pump(): void {
    while (this.handler && this.running < this.concurrency && this.waiting.length > 0) {
      const job = this.waiting.shift();
      if (!job) break;
      this.running++;
      void this.handler(job)
        .catch((err: unknown) => this.onError(job, err))
        .finally(() => {
          this.running--;
          this.pump();
          this.notify();
        });
    }
    this.notify();
  }

  private notify(): void {
    if (this.running > 0 || this.waiting.length > 0) return;
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
  }

  idle(): Promise<void> {
    if (this.running === 0 && this.waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async close(): Promise<void> {
    this.closed = true;
    this.waiting.length = 0;
    await this.idle();
  }
}

/** Redis-backed queue (BullMQ) so work survives restarts and can be spread over several instances. */
export class BullQueue implements JobQueue {
  readonly kind = 'bullmq';
  private readonly queue: Queue;
  private worker: Worker | undefined;
  private readonly connections: Redis[] = [];

  constructor(
    private readonly redisUrl: string,
    private readonly concurrency = 2,
    private readonly onError: (job: Job, err: unknown) => void = () => undefined,
    private readonly name = 'bigpicture',
  ) {
    this.queue = new Queue(this.name, { connection: this.connect() });
  }

  private connect(): Redis {
    // BullMQ requires blocking connections to disable the per-request retry limit.
    const conn = new Redis(this.redisUrl, { maxRetriesPerRequest: null });
    conn.on('error', () => undefined);
    this.connections.push(conn);
    return conn;
  }

  async enqueue(job: Job): Promise<void> {
    await this.queue.add(job.type, job, {
      jobId: `${job.type}-${job.id}-${Date.now()}`,
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }

  start(handler: JobHandler): void {
    this.worker = new Worker(
      this.name,
      async (bullJob) => {
        const data = bullJob.data as Job;
        try {
          await handler(data);
        } catch (err) {
          this.onError(data, err);
        }
      },
      { connection: this.connect(), concurrency: this.concurrency },
    );
    this.worker.on('error', () => undefined);
  }

  async idle(): Promise<void> {
    for (let i = 0; i < 600; i++) {
      const counts = await this.queue.getJobCounts('waiting', 'active', 'delayed');
      if ((counts.waiting ?? 0) + (counts.active ?? 0) + (counts.delayed ?? 0) === 0) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async close(): Promise<void> {
    await this.worker?.close();
    await this.queue.close();
    for (const c of this.connections) c.disconnect();
  }
}

export function createQueue(
  config: AppConfig,
  onError: (job: Job, err: unknown) => void = () => undefined,
): JobQueue {
  if (config.REDIS_URL) return new BullQueue(config.REDIS_URL, 2, onError);
  return new InlineQueue(2, onError);
}
