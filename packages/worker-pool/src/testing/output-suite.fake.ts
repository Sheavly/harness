import { expect, it } from 'vitest';
import type { WorkerPool } from '../worker-pool/worker-pool.service.js';
import { useTrackedPools } from './tracked-pools.fake.js';
import { scriptedWorker, testWorkerPool } from './worker-pool.fake.js';

/** What a worker may do that no format's reader takes for an answer, whatever the format: the same for all. */
const COMMON_FAILED_ANSWERS: [string, string][] = [
  ['a message that is not an object', "postMessage('text')"],
  ['an error thrown', "throw new Error('/secret/path')"],
  ['an exit without an answer', 'process.exit(0)'],
];

/**
 * Registers the tests that what a worker posts is data to check: each case is the body of a worker
 * (`postMessage(m)` tells the parent), and every one of them, with the cases every format shares,
 * ends as `failed`, not a verdict on the file and never kept, with no worker left behind. `run`
 * runs one job of the format on the pool over the worker file it is given.
 */
export function describeFailedAnswers(params: {
  cases: [string, string][];
  run: (params: { pool: WorkerPool; workerUrl: URL }) => Promise<{ status: string }>;
}): void {
  const track = useTrackedPools();

  it.each([...params.cases, ...COMMON_FAILED_ANSWERS])('is failed for %s', async (_name, body) => {
    const pool = track(testWorkerPool());

    expect(await params.run({ pool, workerUrl: scriptedWorker(body) })).toEqual({
      status: 'failed',
    });
    expect(pool.liveWorkers).toBe(0);
  });
}
