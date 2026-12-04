import { describe, expect, it, vi } from 'vitest';
import { postingWorker, toyJob } from '../../testing/toy-job.fake.js';
import type { ToyOutput } from '../../testing/toy-job.types.js';
import { useTrackedPools } from '../../testing/tracked-pools.fake.js';
import { inlineWorker, testWorkerPool } from '../../testing/worker-pool.fake.js';
import { OutcomeCache } from '../outcome-cache.service.js';
import type { PoolFailure, WorkerRead } from '../worker-pool.types.js';
import { WorkerReader } from '../worker-reader.service.js';

type Outcome = { text: string };

const never = new AbortController().signal;
const input = new Uint8Array([1]);
const TTL_MS = 60_000;
const STALLED = inlineWorker('setInterval(() => {}, 1000);');
const CRASHING = inlineWorker("throw new Error('boom');");
const OK = postingWorker({ message: "{ status: 'ok', value: 'the text' }" });
const STALL_DEADLINE_MS = 60;
// A worker that must answer needs time to start on a loaded machine; only a stalled one is meant to
// hit its deadline, which then comes whatever the load.
const ANSWER_DEADLINE_MS = 30_000;
const track = useTrackedPools();

type ToyState = { workerUrl: URL; deadlineMs: number; budgetMs: number | undefined };

/** Switches the next read to a worker that answers or crashes, with time enough to do so. */
function answerWith(state: ToyState, workerUrl: URL) {
  state.workerUrl = workerUrl;
  state.deadlineMs = ANSWER_DEADLINE_MS;
}

function concludeToy(output: ToyOutput | PoolFailure): WorkerRead<Outcome> {
  return output.status === 'ok' ? { text: output.value } : { retry: true };
}

/** A reader whose worker file, deadline and budget a test changes between reads, on a clock it sets. */
function timeoutReader(params: { cacheTimeoutMs?: number } = {}) {
  const state: ToyState = {
    workerUrl: STALLED,
    deadlineMs: STALL_DEADLINE_MS,
    budgetMs: undefined,
  };
  const clock = { now: 0 };
  const pool = track(testWorkerPool());
  const run = vi.spyOn(pool, 'run');
  const cache = new OutcomeCache<Outcome>({ maxEntries: 8, maxSize: 100, sizeOf: () => 1 });
  const reader = new WorkerReader<Uint8Array, ToyOutput, Outcome>({
    pool,
    cache,
    jobFor: () => toyJob(state),
    conclude: concludeToy,
    now: () => clock.now,
    ...params,
  });

  return { reader, state, clock, run, cache, pool };
}

const read = (reader: ReturnType<typeof timeoutReader>['reader'], signal = never) =>
  reader.read({ key: 'k', input, signal });

describe('a format that caches its timeouts', () => {
  it('answers a deadline again within the time to live without a worker, and retries after it', async () => {
    const { reader, clock, run, cache } = timeoutReader({ cacheTimeoutMs: TTL_MS });

    expect(await read(reader)).toEqual({ retry: true });
    clock.now = TTL_MS - 1;
    expect(await read(reader)).toEqual({ retry: true });
    expect(run).toHaveBeenCalledTimes(1);

    clock.now = TTL_MS;
    expect(await read(reader)).toEqual({ retry: true });
    expect(run).toHaveBeenCalledTimes(2);
    expect(cache.entries).toBe(0);
  });

  it('never caches an abort', async () => {
    const { reader, state, run, pool } = timeoutReader({ cacheTimeoutMs: TTL_MS });
    const controller = new AbortController();
    const aborted = read(reader, controller.signal).catch((caughtError: unknown) => caughtError);

    await vi.waitFor(() => expect(pool.liveWorkers).toBe(1));
    controller.abort(new Error('cancelled'));
    expect(await aborted).toMatchObject({ message: 'cancelled' });

    answerWith(state, OK);
    expect(await read(reader)).toEqual({ text: 'the text' });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'a deadline that was the caller’s budget running out',
      (state: ToyState) => {
        state.deadlineMs = ANSWER_DEADLINE_MS;
        state.budgetMs = STALL_DEADLINE_MS;
      },
    ],
    [
      'a crashed worker',
      (state: ToyState) => {
        answerWith(state, CRASHING);
      },
    ],
  ])('never caches %s', async (_name, arrange) => {
    const { reader, state, run } = timeoutReader({ cacheTimeoutMs: TTL_MS });

    arrange(state);

    expect(await read(reader)).toEqual({ retry: true });
    expect(await read(reader)).toEqual({ retry: true });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('lets a later success replace it, and keeps that success in the permanent cache', async () => {
    const { reader, state, clock, run, cache } = timeoutReader({ cacheTimeoutMs: TTL_MS });

    await read(reader);
    clock.now = TTL_MS;
    answerWith(state, OK);

    expect(await read(reader)).toEqual({ text: 'the text' });
    expect(await read(reader)).toEqual({ text: 'the text' });
    expect(run).toHaveBeenCalledTimes(2);
    expect(cache.entries).toBe(1);
  });

  it('forgets a deadline once another answer to the same bytes comes', async () => {
    const { reader, state, clock, run } = timeoutReader({ cacheTimeoutMs: TTL_MS });

    await read(reader);
    clock.now = TTL_MS;
    answerWith(state, CRASHING);
    await read(reader);
    state.workerUrl = STALLED;
    state.deadlineMs = STALL_DEADLINE_MS;
    await read(reader);

    expect(run).toHaveBeenCalledTimes(3);
  });
});

describe('a format that does not opt in', () => {
  it('retries a deadline on every read', async () => {
    const { reader, run } = timeoutReader();

    await read(reader);
    await read(reader);

    expect(run).toHaveBeenCalledTimes(2);
  });
});
