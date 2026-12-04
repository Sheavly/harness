import type { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { postingWorker, toyJob } from '../../testing/toy-job.fake.js';
import { useTrackedPools } from '../../testing/tracked-pools.fake.js';
import { testWorkerPool } from '../../testing/worker-pool.fake.js';
import { WorkerPoolBusyError } from '../worker-pool.errors.js';

type FakeWorker = EventEmitter & { terminated: boolean };

// A stand-in for the thread, so a test drives what a real one only does by chance (a message that
// cannot be read, an abort in the very tick a slot is granted) and sees how many were ever made.
const made = vi.hoisted(() => {
  const workers: FakeWorker[] = [];
  const terminate: { failure?: Error | undefined } = {};

  return { workers, terminate };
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

      if (made.terminate.failure) return Promise.reject(made.terminate.failure);

      return Promise.resolve(1);
    }
  }

  return { Worker };
});

const never = new AbortController().signal;
const job = toyJob({ workerUrl: postingWorker({ message: 'null' }) });
const track = useTrackedPools();
const verdict = { status: 'verdict' };

/** The nth worker the pool made, once it exists (a worker is made a tick after its slot is granted). */
async function workerAt(index: number): Promise<FakeWorker> {
  await vi.waitFor(() => expect(made.workers.length).toBeGreaterThan(index));

  return made.workers[index]!;
}

afterEach(() => {
  made.workers.length = 0;
  made.terminate.failure = undefined;
});

describe('a worker that cannot be terminated', () => {
  it('is reported to onTerminateFailure, and the job still gets its answer and frees its slot', async () => {
    const onTerminateFailure = vi.fn();
    const pool = track(testWorkerPool({ onTerminateFailure }));
    const failure = new Error('terminate failed');

    made.terminate.failure = failure;

    const run = pool.run({ job, signal: never });

    (await workerAt(0)).emit('message', verdict);

    expect(await run).toEqual(verdict);
    expect(onTerminateFailure).toHaveBeenCalledWith(failure);
    expect(pool.liveWorkers).toBe(0);
  });

  it('is dropped without a handler: no unhandled rejection, and close still resolves', async () => {
    const pool = track(testWorkerPool());

    made.terminate.failure = new Error('terminate failed');

    const run = pool.run({ job, signal: never });

    await workerAt(0);
    await pool.close();

    expect(await run).toEqual({ status: 'failed' });
  });
});

describe('a worker the pool cannot trust', () => {
  it('is failed, and terminated, when its message cannot be read', async () => {
    const pool = track(testWorkerPool());
    const run = pool.run({ job, signal: never });

    (await workerAt(0)).emit('messageerror', new Error('cannot deserialize'));

    expect(await run).toEqual({ status: 'failed' });
    expect(made.workers[0]?.terminated).toBe(true);
    expect(pool.liveWorkers).toBe(0);
  });

  it('is harmless when it exits after its answer: the answer stands', async () => {
    const pool = track(testWorkerPool());
    const run = pool.run({ job, signal: never });
    const worker = await workerAt(0);

    worker.emit('message', { status: 'ok', value: 'hi' });
    worker.emit('exit', 0);

    expect(await run).toEqual({ status: 'ok', value: 'hi' });
    expect(pool.liveWorkers).toBe(0);
  });

  it('is failed, not a verdict, when it crashes or exits without an answer', async () => {
    const pool = track(testWorkerPool());
    const crashed = pool.run({ job, signal: never });

    (await workerAt(0)).emit('error', new Error('boom'));
    expect(await crashed).toEqual({ status: 'failed' });

    const left = pool.run({ job, signal: never });

    (await workerAt(1)).emit('exit', 1);
    expect(await left).toEqual({ status: 'failed' });
  });

  it('is memory when the thread says it ran out of heap', async () => {
    const pool = track(testWorkerPool());
    const run = pool.run({ job, signal: never });

    (await workerAt(0)).emit(
      'error',
      Object.assign(new Error('heap'), { code: 'ERR_WORKER_OUT_OF_MEMORY' }),
    );

    expect(await run).toEqual({ status: 'memory' });
  });
});

describe('a slot that is granted late', () => {
  it('starts no worker for a job aborted in the tick its slot was granted', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 1, maxQueued: 2 }));
    const controller = new AbortController();
    const first = pool.run({ job, signal: never }).then(() => controller.abort(new Error('late')));
    const second = pool
      .run({ job, signal: controller.signal })
      .catch((caughtError: unknown) => caughtError);

    (await workerAt(0)).emit('message', verdict);
    await first;

    expect(await second).toMatchObject({ message: 'late' });
    expect(made.workers).toHaveLength(1);
    expect(pool.liveWorkers).toBe(0);
  });

  it('starts no worker for a job that acquired its slot but not yet its worker when the pool closes', async () => {
    const pool = track(testWorkerPool());
    const run = pool.run({ job, signal: never }).catch((caughtError: unknown) => caughtError);

    await pool.close();

    expect(await run).toBeInstanceOf(WorkerPoolBusyError);
    expect(made.workers).toHaveLength(0);
    expect(pool.liveWorkers).toBe(0);
  });

  it('starts no worker for a waiter the close wakes', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 1 }));
    const first = pool.run({ job, signal: never });
    const second = pool.run({ job, signal: never }).catch((caughtError: unknown) => caughtError);

    await workerAt(0);
    await pool.close();

    expect(await second).toBeInstanceOf(WorkerPoolBusyError);
    expect(await first).toEqual({ status: 'failed' });
    expect(made.workers).toHaveLength(1);
  });
});

describe('the time a job may take', () => {
  it('answers a job that waited too long for a worker as busy, and leaves the queue', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 1, maxQueued: 2, queueWaitMs: 50 }));
    const first = pool.run({ job, signal: never });

    await expect(pool.run({ job, signal: never })).rejects.toBeInstanceOf(WorkerPoolBusyError);

    // The one that waited is gone from the queue: the next gets the slot when the first ends.
    const third = pool.run({ job, signal: never });

    (await workerAt(0)).emit('message', verdict);
    expect(await first).toEqual(verdict);
    (await workerAt(1)).emit('message', { status: 'ok', value: 'third' });
    expect(await third).toEqual({ status: 'ok', value: 'third' });
  });

  it('ends a job at what is left of the caller’s budget when that is less than the deadline', async () => {
    const pool = track(testWorkerPool());
    const started = performance.now();
    const budgeted = { ...job, deadlineMs: 60_000, budgetMs: 150 };

    expect(await pool.run({ job: budgeted, signal: never })).toEqual({
      status: 'timeout',
      cutByBudget: true,
    });
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(made.workers[0]?.terminated).toBe(true);
  });

  it('starts no worker when the wait used the whole budget', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 1, maxQueued: 2, queueWaitMs: 5000 }));
    const first = pool.run({ job, signal: never });
    const second = pool.run({ job: { ...job, budgetMs: 40 }, signal: never });

    const holder = await workerAt(0);

    await new Promise((resolve) => setTimeout(resolve, 80));
    holder.emit('message', verdict);
    await first;

    expect(await second).toEqual({ status: 'timeout', cutByBudget: true });
    expect(made.workers).toHaveLength(1);
  });
});
