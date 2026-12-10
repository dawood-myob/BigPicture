import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { testConfig } from '../src/config.js';
import { BullQueue, InlineQueue, type Job } from '../src/lib/queue.js';
import { FileStore, MemoryStore, S3Store, type ObjectStore } from '../src/lib/storage.js';

function storeContract(name: string, make: () => ObjectStore | Promise<ObjectStore>) {
  describe(`${name} object store`, () => {
    it('stores, reads and deletes objects', async () => {
      const store = await make();
      const key = `contract/${randomBytes(6).toString('hex')}`;
      const data = randomBytes(2048);
      expect(await store.get(key)).toBeUndefined();
      await store.put(key, data, 'image/png');
      const read = await store.get(key);
      expect(read?.contentType).toBe('image/png');
      expect(read?.data.equals(data)).toBe(true);
      await store.delete(key);
      expect(await store.get(key)).toBeUndefined();
      await store.close();
    });
  });
}

storeContract('memory', () => new MemoryStore());

const dir = mkdtempSync(join(tmpdir(), 'bp-store-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
storeContract('file', () => new FileStore(dir));

describe('file store safety', () => {
  it('refuses keys that escape its directory', async () => {
    const store = new FileStore(dir);
    await expect(store.put('../escape', Buffer.from('x'), 'text/plain')).rejects.toThrow();
    await expect(store.get('../../etc/passwd')).rejects.toThrow();
  });
});

describe('inline queue', () => {
  it('runs jobs with limited concurrency and reports failures', async () => {
    const errors: string[] = [];
    const queue = new InlineQueue(2, (job) => errors.push(job.id));
    let active = 0;
    let peak = 0;
    const done: string[] = [];
    queue.start(async (job) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      if (job.id === 'bad') throw new Error('boom');
      done.push(job.id);
    });
    for (const id of ['1', '2', '3', 'bad', '4']) await queue.enqueue({ type: 't', id });
    await queue.idle();
    expect(peak).toBe(2);
    expect(done.sort()).toEqual(['1', '2', '3', '4']);
    expect(errors).toEqual(['bad']);
    await queue.close();
  });

  it('holds jobs until a handler starts', async () => {
    const queue = new InlineQueue();
    const seen: string[] = [];
    await queue.enqueue({ type: 't', id: 'early' });
    queue.start((job) => {
      seen.push(job.id);
      return Promise.resolve();
    });
    await queue.idle();
    expect(seen).toEqual(['early']);
  });
});

// Real infrastructure: run `docker compose up -d` and set these to include them.
const s3Endpoint = process.env.TEST_S3_ENDPOINT;
const redisUrl = process.env.TEST_REDIS_URL;

describe.skipIf(!s3Endpoint)('S3-compatible storage (real service)', () => {
  storeContract('s3', () =>
    S3Store.fromConfig(
      testConfig({
        S3_ENDPOINT: s3Endpoint ?? '',
        S3_BUCKET: `bp-test-${randomBytes(4).toString('hex')}`,
        S3_ACCESS_KEY: process.env.TEST_S3_ACCESS_KEY ?? 'bigpicture',
        S3_SECRET_KEY: process.env.TEST_S3_SECRET_KEY ?? 'bigpicture-secret',
      }),
    ),
  );
});

describe.skipIf(!redisUrl)('BullMQ queue (real Redis)', () => {
  it('delivers jobs to the worker and survives handler errors', async () => {
    const errors: string[] = [];
    const queue = new BullQueue(
      redisUrl ?? '',
      2,
      (job: Job) => errors.push(job.id),
      `bp-test-${randomBytes(4).toString('hex')}`,
    );
    const done: string[] = [];
    queue.start((job) => {
      if (job.id === 'bad') return Promise.reject(new Error('boom'));
      done.push(job.id);
      return Promise.resolve();
    });
    for (const id of ['a', 'b', 'bad', 'c']) await queue.enqueue({ type: 'sketch', id });
    await queue.idle();
    // idle() only sees the queue; give the last handler a moment to finish.
    await new Promise((r) => setTimeout(r, 200));
    expect(done.sort()).toEqual(['a', 'b', 'c']);
    expect(errors).toEqual(['bad']);
    await queue.close();
  }, 20_000);
});
