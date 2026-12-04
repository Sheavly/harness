import { WorkerPool } from '../worker-pool/worker-pool.service.js';
import type { WorkerPoolOptions } from '../worker-pool/worker-pool.types.js';

/** A pool with roomy bounds, any of which a test replaces. */
export function testWorkerPool(overrides: Partial<WorkerPoolOptions> = {}): WorkerPool {
  return new WorkerPool({ maxWorkers: 2, maxQueued: 4, queueWaitMs: 5000, ...overrides });
}

/** A worker file that runs `body`, in which `postMessage(m)` tells the parent `m`. */
export function scriptedWorker(body: string): URL {
  return inlineWorker(
    `import { parentPort } from 'node:worker_threads';const postMessage = (m) => parentPort.postMessage(m);${body}`,
  );
}

/** A worker file written inline, as a `data:` URL, for the behaviours a real file cannot make on demand. */
export function inlineWorker(source: string): URL {
  return new URL(`data:text/javascript,${encodeURIComponent(source)}`);
}
