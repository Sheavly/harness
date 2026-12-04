import type { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { testPool } from '../../testing/pdf-pool.fake.js';
import type { PdfWorkerPool } from '../pdf-pool.service.js';

type FakeWorker = EventEmitter & { terminated: boolean };

// A stand-in for the thread, so a test drives what a real one only does by chance (a message that
// cannot be read, an abort in the very tick a slot is granted) and sees how many were ever made.
const made = vi.hoisted(() => {
  const workers: FakeWorker[] = [];

  return { workers };
});

vi.mock('node:worker_threads', async () => {
  const { EventEmitter: Emitter } = await import('node:events');

  class Worker extends Emitter {
    terminated = false;
    readonly stdout = { resume: () => undefined };
    readonly stderr = { resume: () => undefined };

    constructor() {
      super();
      made.workers.push(this);
    }

    terminate(): Promise<number> {
      this.terminated = true;
      this.emit('exit', 1);

      return Promise.resolve(1);
    }
  }

  return { Worker };
});

const bytes = new Uint8Array([1, 2, 3]);
const never = new AbortController().signal;
const pools: PdfWorkerPool[] = [];

function track(pool: PdfWorkerPool): PdfWorkerPool {
  pools.push(pool);

  return pool;
}

/** The nth worker the pool made, once it exists (a worker is made a tick after its slot is granted). */
async function workerAt(index: number): Promise<FakeWorker> {
  await vi.waitFor(() => expect(made.workers.length).toBeGreaterThan(index));

  return made.workers[index]!;
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
  made.workers.length = 0;
});

describe('a worker the pool cannot trust', () => {
  it('is failed, and terminated, when its message cannot be read', async () => {
    const pool = track(testPool());
    const parse = pool.run({ bytes, signal: never });

    (await workerAt(0)).emit('messageerror', new Error('cannot deserialize'));

    expect(await parse).toEqual({ status: 'failed' });
    expect(made.workers[0]?.terminated).toBe(true);
    expect(pool.liveWorkers).toBe(0);
  });

  it('is harmless when it exits after its answer: the answer stands', async () => {
    const pool = track(testPool());
    const parse = pool.run({ bytes, signal: never });
    const worker = await workerAt(0);

    worker.emit('message', { status: 'ok', totalPages: 1, pages: ['hi'] });
    worker.emit('exit', 0);

    expect(await parse).toEqual({ status: 'ok', totalPages: 1, pages: ['hi'] });
    expect(pool.liveWorkers).toBe(0);
  });

  it('is failed, not unreadable, when it crashes or exits without an answer', async () => {
    const pool = track(testPool());
    const crashed = pool.run({ bytes, signal: never });

    (await workerAt(0)).emit('error', new Error('boom'));
    expect(await crashed).toEqual({ status: 'failed' });

    const left = pool.run({ bytes, signal: never });

    (await workerAt(1)).emit('exit', 1);
    expect(await left).toEqual({ status: 'failed' });
  });
});

describe('a slot that is granted late', () => {
  it('starts no worker for a parse aborted in the tick its slot was granted', async () => {
    const pool = track(testPool({ maxWorkers: 1, maxQueued: 2 }));
    const controller = new AbortController();
    const first = pool
      .run({ bytes, signal: never })
      .then(() => controller.abort(new Error('late')));
    const second = pool
      .run({ bytes, signal: controller.signal })
      .catch((caughtError: unknown) => caughtError);

    (await workerAt(0)).emit('message', { status: 'unreadable' });
    await first;

    expect(await second).toMatchObject({ message: 'late' });
    expect(made.workers).toHaveLength(1);
    expect(pool.liveWorkers).toBe(0);
  });

  it('starts no worker for a parse that acquired its slot but not yet its worker when the pool closes', async () => {
    const pool = track(testPool());
    const parse = pool.run({ bytes, signal: never }).catch((caughtError: unknown) => caughtError);

    await pool.close();

    expect(await parse).toBeInstanceOf(AttachmentError);
    expect(made.workers).toHaveLength(0);
    expect(pool.liveWorkers).toBe(0);
  });

  it('starts no worker for a waiter the close wakes', async () => {
    const pool = track(testPool({ maxWorkers: 1 }));
    const first = pool.run({ bytes, signal: never });
    const second = pool.run({ bytes, signal: never }).catch((caughtError: unknown) => caughtError);

    await workerAt(0);
    await pool.close();

    expect(await second).toBeInstanceOf(AttachmentError);
    expect(await first).toEqual({ status: 'failed' });
    expect(made.workers).toHaveLength(1);
  });
});

describe('the time a parse may take', () => {
  it('answers a parse that waited too long for a worker as unavailable, and leaves the queue', async () => {
    const pool = track(testPool({ maxWorkers: 1, maxQueued: 2, queueWaitMs: 50 }));
    const first = pool.run({ bytes, signal: never });

    await expect(pool.run({ bytes, signal: never })).rejects.toMatchObject({
      reason: 'unavailable',
    });

    // The one that waited is gone from the queue: the next gets the slot when the first ends.
    const third = pool.run({ bytes, signal: never });

    (await workerAt(0)).emit('message', { status: 'unreadable' });
    expect(await first).toEqual({ status: 'unreadable' });
    (await workerAt(1)).emit('message', { status: 'encrypted' });
    expect(await third).toEqual({ status: 'encrypted' });
  });

  it('ends a parse at what is left of the caller’s budget when that is less than the deadline', async () => {
    const pool = track(testPool({ deadlineMs: 60_000 }));
    const started = performance.now();

    expect(await pool.run({ bytes, signal: never, budgetMs: 150 })).toEqual({ status: 'timeout' });
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(made.workers[0]?.terminated).toBe(true);
  });

  it('starts no worker when the wait used the whole budget', async () => {
    const pool = track(testPool({ maxWorkers: 1, maxQueued: 2, queueWaitMs: 5000 }));
    const first = pool.run({ bytes, signal: never });
    const second = pool.run({ bytes, signal: never, budgetMs: 40 });

    const holder = await workerAt(0);

    await new Promise((resolve) => setTimeout(resolve, 80));
    holder.emit('message', { status: 'unreadable' });
    await first;

    expect(await second).toEqual({ status: 'timeout' });
    expect(made.workers).toHaveLength(1);
  });
});
