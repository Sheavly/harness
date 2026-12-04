import type { WorkerResourceLimits } from '../worker-pool/worker-pool.types.js';

/** Heap limits as small as a worker can start with: for a test that fills memory on purpose. */
export const TINY_HEAP: WorkerResourceLimits = {
  maxOldGenerationSizeMb: 16,
  maxYoungGenerationSizeMb: 4,
  stackSizeMb: 1,
};

/** The production heap limits of a worker, which a job that is not about memory may use. */
export const ROOMY_HEAP: WorkerResourceLimits = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  stackSizeMb: 4,
};

/** The longest text the toy check takes. */
export const TOY_MAX_CHARS = 100;
