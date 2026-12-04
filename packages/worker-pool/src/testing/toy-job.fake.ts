import type { PoolFailure, WorkerJob } from '../worker-pool/worker-pool.types.js';
import { ROOMY_HEAP, TOY_MAX_CHARS } from './worker-pool.constants.js';
import { inlineWorker } from './worker-pool.fake.js';
import type { ToyOutput } from './toy-job.types.js';

/** The check the pool's callers do at the boundary, in miniature: anything else is `failed`. */
function parseToyOutput(value: unknown): ToyOutput | PoolFailure {
  if (typeof value !== 'object' || value === null) return { status: 'failed' };

  const { status, value: text } = value as Record<string, unknown>;

  if (status === 'verdict') return { status: 'verdict' };

  if (status === 'ok' && typeof text === 'string' && text.length <= TOY_MAX_CHARS) {
    return { status: 'ok', value: text };
  }

  return { status: 'failed' };
}

/** A worker file that posts `message` (JavaScript source of the message) after `delayMs`. */
export function postingWorker(params: { message: string; delayMs?: number }): URL {
  const { message, delayMs = 0 } = params;

  return inlineWorker(
    "import { parentPort } from 'node:worker_threads';" +
      `setTimeout(() => parentPort.postMessage(${message}), ${String(delayMs)});`,
  );
}

/** A job over a worker file, with roomy limits and the toy check; a test replaces what it is about. */
export function toyJob(overrides: Partial<WorkerJob<ToyOutput>> & { workerUrl: URL }) {
  return {
    workerData: { bytes: new Uint8Array([1, 2, 3]) },
    resourceLimits: ROOMY_HEAP,
    deadlineMs: 8000,
    parseOutput: parseToyOutput,
    ...overrides,
  } satisfies WorkerJob<ToyOutput>;
}
