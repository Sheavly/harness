import { describe, expect, it, vi } from 'vitest';
import { describeReaderKeeps } from '../../testing/reader-suite.fake.js';
import { toyFormat } from '../../testing/toy-format.fake.js';
import { postingWorker } from '../../testing/toy-job.fake.js';
import { useTrackedPools } from '../../testing/tracked-pools.fake.js';
import { inlineWorker, testWorkerPool } from '../../testing/worker-pool.fake.js';
import type { WorkerPool } from '../worker-pool.service.js';

const never = new AbortController().signal;
const track = useTrackedPools();
const STALLED = inlineWorker('setInterval(() => {}, 1000);');
const SLOW_OK = postingWorker({ message: "{ status: 'ok', value: 'slow text' }", delayMs: 300 });

/** A toy reader on a tracked pool (the shared one when given): the pool is returned to look into. */
function readerWith(params: { workerUrl?: URL; pool?: WorkerPool } = {}) {
  const { workerUrl, pool = testWorkerPool() } = params;

  return { ...toyFormat.readerOver({ pool: track(pool), workerUrl }), pool };
}

// What a reader keeps and how callers of the same bytes share one read: the suite every format passes.
describeReaderKeeps(toyFormat);

describe('what a read does not keep', () => {
  it('does not keep an abort', async () => {
    const { reader, cache } = readerWith({ workerUrl: STALLED });
    const controller = new AbortController();
    const read = reader
      .read({ key: 'a', input: new Uint8Array(), signal: controller.signal })
      .catch((caughtError: unknown) => caughtError);

    controller.abort(new Error('stopped'));

    expect(await read).toMatchObject({ message: 'stopped' });
    expect(cache.entries).toBe(0);
  });

  it('answers retry for a closed pool and keeps nothing', async () => {
    const { reader, cache } = readerWith();

    await reader.close();

    expect(await reader.read({ key: 'a', input: new Uint8Array(), signal: never })).toEqual({
      retry: true,
    });
    expect(cache.entries).toBe(0);
  });
});

describe('callers of the same bytes', () => {
  const input = new Uint8Array([1]);

  it('keep the parse when one of two aborts: the other still gets the text', async () => {
    const { reader, pool } = readerWith({ workerUrl: SLOW_OK });
    const run = vi.spyOn(pool, 'run');
    const leaving = new AbortController();
    const gone = reader
      .read({ key: 'k', input, signal: leaving.signal })
      .catch((caughtError: unknown) => caughtError);
    const staying = reader.read({ key: 'k', input, signal: never });

    await vi.waitFor(() => expect(pool.liveWorkers).toBe(1));
    leaving.abort(new Error('one left'));

    expect(await gone).toMatchObject({ message: 'one left' });
    expect(pool.liveWorkers).toBe(1);
    expect(await staying).toEqual({ text: 'slow text' });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('stop the parse, and terminate its worker, when the last one that waits aborts', async () => {
    const { reader, pool } = readerWith({ workerUrl: STALLED });
    const first = new AbortController();
    const second = new AbortController();
    const reads = [first, second].map((controller) =>
      reader
        .read({ key: 'k', input, signal: controller.signal })
        .catch((caughtError: unknown) => caughtError),
    );

    await vi.waitFor(() => expect(pool.liveWorkers).toBe(1));
    first.abort(new Error('first'));
    await reads[0];
    expect(pool.liveWorkers).toBe(1);

    second.abort(new Error('second'));

    expect(await reads[1]).toMatchObject({ message: 'second' });
    await vi.waitFor(() => expect(pool.liveWorkers).toBe(0));
    expect(reader.inFlight).toBe(0);
  });

  it('start a new parse for the same bytes after the last waiter aborted', async () => {
    const { reader, pool } = readerWith();
    const run = vi.spyOn(pool, 'run');
    const controller = new AbortController();
    const aborted = reader
      .read({ key: 'k', input, signal: controller.signal })
      .catch((caughtError: unknown) => caughtError);

    controller.abort(new Error('early'));
    await aborted;

    expect(await reader.read({ key: 'k', input, signal: never })).toEqual({ text: 'the text' });
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('readers over one pool', () => {
  it('share its bound: two kinds of file never run more workers than the pool allows', async () => {
    const pool = testWorkerPool({ maxWorkers: 1, maxQueued: 4 });
    const one = readerWith({ workerUrl: SLOW_OK, pool });
    const other = readerWith({ workerUrl: SLOW_OK, pool });
    let most = 0;
    const timer = setInterval(() => {
      most = Math.max(most, pool.liveWorkers);
    }, 5);
    const reads = [
      one.reader.read({ key: 'a', input: new Uint8Array([1]), signal: never }),
      other.reader.read({ key: 'b', input: new Uint8Array([2]), signal: never }),
    ];

    await Promise.all(reads).finally(() => clearInterval(timer));

    expect(most).toBe(1);
    expect(one.cache.entries).toBe(1);
    expect(other.cache.entries).toBe(1);
  });
});
