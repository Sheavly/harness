import { describe, expect, it } from 'vitest';
import { maxEventLoopDelayMs } from '../../testing/event-loop.fake.js';
import { describeFailedAnswers } from '../../testing/output-suite.fake.js';
import { useTrackedPools } from '../../testing/tracked-pools.fake.js';
import { TINY_HEAP } from '../../testing/worker-pool.constants.js';
import { inlineWorker, testWorkerPool } from '../../testing/worker-pool.fake.js';
import { postingWorker, toyJob } from '../../testing/toy-job.fake.js';
import { WorkerPoolAbortedError, WorkerPoolBusyError } from '../worker-pool.errors.js';

const never = new AbortController().signal;
const track = useTrackedPools();

describe('a job in the pool', () => {
  it('runs in a worker, gets only its workerData, and leaves no worker behind', async () => {
    const pool = track(testWorkerPool());
    const job = toyJob({
      workerUrl: inlineWorker(
        "import { parentPort, workerData } from 'node:worker_threads';" +
          "parentPort.postMessage({ status: 'ok', value: String(workerData.bytes.length) });",
      ),
    });

    expect(await pool.run({ job, signal: never })).toEqual({ status: 'ok', value: '3' });
    expect(pool.liveWorkers).toBe(0);
  });

  it('keeps the caller’s data whole: it is copied to the worker, not transferred', async () => {
    const pool = track(testWorkerPool());
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const job = toyJob({
      workerUrl: postingWorker({ message: "{ status: 'verdict' }" }),
      workerData: { bytes },
    });

    await pool.run({ job, signal: never });

    expect(bytes.byteLength).toBe(4);
  });

  it.each([
    ['never answers', 'setInterval(() => {}, 1000);'],
    ['spins on the CPU', 'while (true) {}'],
  ])(
    'is stopped at the deadline when the worker %s, and the event loop stays free',
    async (_how, source) => {
      const pool = track(testWorkerPool());
      const job = toyJob({ workerUrl: inlineWorker(source), deadlineMs: 300 });
      const run = pool.run({ job, signal: never });
      const stall = await maxEventLoopDelayMs(run);

      expect(await run).toEqual({ status: 'timeout' });
      // The worker spins on its own thread: this one's loop is never held for anything like a second.
      expect(stall).toBeLessThan(1000);
      expect(pool.liveWorkers).toBe(0);
    },
  );

  it('is stopped by the heap limit when the worker fills memory, not the server', async () => {
    const pool = track(testWorkerPool());
    const job = toyJob({
      resourceLimits: TINY_HEAP,
      workerUrl: inlineWorker(
        'const held = []; while (true) held.push(new Array(100000).fill(1));',
      ),
    });

    expect(await pool.run({ job, signal: never })).toEqual({ status: 'memory' });
    expect(pool.liveWorkers).toBe(0);
  });

  it('terminates the worker when the signal aborts mid-job, and rejects with the reason', async () => {
    const pool = track(testWorkerPool());
    const controller = new AbortController();
    const run = pool.run({
      job: toyJob({ workerUrl: inlineWorker('while (true) {}') }),
      signal: controller.signal,
    });

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pool.liveWorkers).toBe(1);
    controller.abort(new Error('the call ended'));

    await expect(run).rejects.toThrow('the call ended');
    expect(pool.liveWorkers).toBe(0);
  });

  it('wraps an abort reason that is not an Error, keeping it as the cause', async () => {
    const pool = track(testWorkerPool());
    const controller = new AbortController();
    const run = pool.run({
      job: toyJob({ workerUrl: inlineWorker('setInterval(() => {}, 1000);') }),
      signal: controller.signal,
    });

    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort('plain text reason');

    const failure = await run.catch((caughtError: unknown) => caughtError);

    expect(failure).toBeInstanceOf(WorkerPoolAbortedError);
    expect(failure).toMatchObject({ cause: 'plain text reason' });
  });

  it('starts no worker for a signal that is already aborted', async () => {
    const pool = track(testWorkerPool());
    const job = toyJob({ workerUrl: postingWorker({ message: "{ status: 'verdict' }" }) });

    await expect(pool.run({ job, signal: AbortSignal.abort(new Error('early')) })).rejects.toThrow(
      'early',
    );
    expect(pool.liveWorkers).toBe(0);
  });

  it('gives the worker no environment variable of the server', async () => {
    const pool = track(testWorkerPool());
    const job = toyJob({
      workerUrl: postingWorker({
        message: "{ status: 'ok', value: String(Object.keys(process.env).length) }",
      }),
    });

    expect(await pool.run({ job, signal: never })).toEqual({ status: 'ok', value: '0' });
  });
});

describe('what a worker says is checked by the job', () => {
  const cases: [string, string][] = [
    ['an answer that is not one', "postMessage({ status: 'pwned' })"],
    ['a text that is not text', "postMessage({ status: 'ok', value: {} })"],
    ['a text longer than the check takes', "postMessage({ status: 'ok', value: 'x'.repeat(101) })"],
  ];

  // Not a verdict on the file, so `failed` (never kept), not what a worker's own verdict would be.
  describeFailedAnswers({
    cases,
    run: ({ pool, workerUrl }) => pool.run({ job: toyJob({ workerUrl }), signal: never }),
  });

  it('rejects, and leaves no worker, when the job’s own check throws: a bug is not a verdict', async () => {
    const pool = track(testWorkerPool());
    const job = toyJob({
      workerUrl: postingWorker({ message: "{ status: 'verdict' }" }),
      parseOutput: () => {
        throw new Error('the check broke');
      },
    });

    await expect(pool.run({ job, signal: never })).rejects.toThrow('the check broke');
    expect(pool.liveWorkers).toBe(0);
  });

  it('takes the worker’s own verdict as the job reads it', async () => {
    const pool = track(testWorkerPool());
    const job = toyJob({ workerUrl: postingWorker({ message: "{ status: 'verdict' }" }) });

    expect(await pool.run({ job, signal: never })).toEqual({ status: 'verdict' });
  });

  it('takes an answer that is followed by an exit as the answer', async () => {
    const pool = track(testWorkerPool());
    const job = toyJob({
      workerUrl: inlineWorker(
        "import { parentPort } from 'node:worker_threads';" +
          "parentPort.postMessage({ status: 'ok', value: 'hi' });process.exit(0);",
      ),
    });

    expect(await pool.run({ job, signal: never })).toEqual({ status: 'ok', value: 'hi' });
  });
});

describe('the pool’s bounds', () => {
  const slow = postingWorker({ message: "{ status: 'verdict' }", delayMs: 150 });

  it('never has more than its workers alive, and serves the rest in order', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 2, maxQueued: 8 }));
    const started: number[] = [];
    let most = 0;
    const timer = setInterval(() => {
      most = Math.max(most, pool.liveWorkers);
    }, 5);
    // The order of starting, not of finishing: how long a worker takes to boot varies, so a later
    // job may well end before an earlier one. The pool reads a job's file when it starts its worker.
    const runs = Array.from({ length: 6 }, (_unused, index) => {
      const job = {
        ...toyJob({ workerUrl: slow }),
        get workerUrl() {
          started.push(index);

          return slow;
        },
      };

      return pool.run({ job, signal: never });
    });

    await Promise.all(runs).finally(() => clearInterval(timer));

    expect(most).toBe(2);
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
    expect(pool.liveWorkers).toBe(0);
  });

  it('shares its workers between jobs of different files: one bound for the whole process', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 1, maxQueued: 4 }));
    const other = postingWorker({ message: "{ status: 'ok', value: 'b' }", delayMs: 150 });
    const first = pool.run({ job: toyJob({ workerUrl: slow }), signal: never });
    const second = pool.run({ job: toyJob({ workerUrl: other }), signal: never });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(pool.liveWorkers).toBe(1);
    expect(await first).toEqual({ status: 'verdict' });
    expect(await second).toEqual({ status: 'ok', value: 'b' });
  });

  it('refuses a job when the queue is full, as busy, without starting a worker', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 1, maxQueued: 1 }));
    const job = toyJob({ workerUrl: slow });
    const first = pool.run({ job, signal: never });
    const second = pool.run({ job, signal: never });
    const refused = await pool
      .run({ job, signal: never })
      .catch((caughtError: unknown) => caughtError);

    expect(refused).toBeInstanceOf(WorkerPoolBusyError);
    expect(pool.liveWorkers).toBe(1);
    await Promise.all([first, second]);
  });

  it('drops a waiting job whose signal aborts, and the next one still runs', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 1, maxQueued: 2 }));
    const job = toyJob({ workerUrl: slow });
    const controller = new AbortController();
    const first = pool.run({ job, signal: never });
    const waiting = pool.run({ job, signal: controller.signal });
    const third = pool.run({ job, signal: never });

    controller.abort(new Error('gone'));

    await expect(waiting).rejects.toThrow('gone');
    expect(await first).toEqual({ status: 'verdict' });
    expect(await third).toEqual({ status: 'verdict' });
    expect(pool.liveWorkers).toBe(0);
  });

  it('stops every worker and refuses later jobs once closed', async () => {
    const pool = track(testWorkerPool({ maxWorkers: 1, maxQueued: 2 }));
    const job = toyJob({ workerUrl: slow });
    const running = pool.run({ job, signal: never });
    const waiting = pool.run({ job, signal: never }).catch((caughtError: unknown) => caughtError);

    await new Promise((resolve) => setTimeout(resolve, 30));
    await pool.close();

    expect(await running).toEqual({ status: 'failed' });
    expect(await waiting).toBeInstanceOf(WorkerPoolBusyError);
    expect(pool.liveWorkers).toBe(0);
    await expect(pool.run({ job, signal: never })).rejects.toBeInstanceOf(WorkerPoolBusyError);
  });
});
