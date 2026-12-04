import type { OutcomeCache } from './outcome-cache.service.js';
import type { WorkerPool } from './worker-pool.service.js';

/** The heap and stack a worker may use, as `worker_threads` `resourceLimits`. */
export type WorkerResourceLimits = {
  maxOldGenerationSizeMb: number;
  maxYoungGenerationSizeMb: number;
  stackSizeMb: number;
};

/**
 * The pool's own bounds, shared by every job it runs: at most `maxWorkers` workers alive at once
 * in the whole process, a first-come queue of at most `maxQueued` that waits at most `queueWaitMs`.
 */
export type WorkerPoolOptions = {
  maxWorkers: number;
  maxQueued: number;
  /** The longest a job may wait for a worker before it is answered as busy. */
  queueWaitMs: number;
  /**
   * Told why terminating a worker failed (the thread is gone or going either way); without it the
   * failure is dropped. The app that creates the pool wires it to its logger.
   */
  onTerminateFailure?: ((error: unknown) => void) | undefined;
};

/**
 * What the pool says when a worker ends without an answer the file owns: never a verdict on the
 * bytes. `cutByBudget` marks a `timeout` that came from the caller's `budgetMs` running out before
 * the job's own deadline: it says nothing about how costly the file is.
 */
export type PoolFailure = {
  status: 'timeout' | 'memory' | 'failed';
  cutByBudget?: true | undefined;
};

/**
 * One piece of work for a worker: what each caller of a shared pool says about its own file format.
 * `Output` is what the worker posts, which the pool never trusts: `parseOutput` checks it once at
 * the boundary and returns an answer of the caller's type, or `{ status: 'failed' }` for one that
 * is not (a worker that lies is no verdict on the file, so it is not kept).
 */
export type WorkerJob<Output extends { status: string }> = {
  /** The worker's entry file; it reads `workerData` and posts one message. */
  workerUrl: URL;
  /** Handed to the worker as `workerData`: copied, never transferred, so the caller's view stays whole. */
  workerData: unknown;
  resourceLimits: WorkerResourceLimits;
  /** The longest the worker may run once it has started. */
  deadlineMs: number;
  /** All the time the caller has from now: the deadline is cut to what is left after the wait. */
  budgetMs?: number | undefined;
  parseOutput: (value: unknown) => Output | PoolFailure;
};

/** What a read of one file gives: what holds for the file (`Outcome`), or `retry` for what does not. */
export type WorkerRead<Outcome> = Outcome | { retry: true };

/** What a reader of text gives for a file: its text, a verdict that holds for the file, or `retry`. */
export type TextRead<Failure> = { text: string } | { failure: Failure } | { retry: true };

/**
 * What a `WorkerReader` is built from. `jobFor` makes the job for an input (a file's bytes);
 * `conclude` turns how a job ended into what holds for the file (kept in the cache) or `retry`
 * (not kept: the next call tries again).
 */
export type WorkerReaderOptions<
  Input,
  Output extends { status: string },
  Outcome extends object,
> = {
  pool: WorkerPool;
  cache: OutcomeCache<Outcome>;
  jobFor: (input: Input) => WorkerJob<Output>;
  conclude: (output: Output | PoolFailure) => WorkerRead<Outcome>;
  /**
   * Opt in to a short negative cache: how long (ms) a read that ended in the job's own deadline is
   * answered again without a worker. Off when absent or 0. Never for an abort, a cut budget, a crash or
   * the memory limit, and never in `cache`.
   */
  cacheTimeoutMs?: number | undefined;
  /** The clock of that cache, in ms; `performance.now` when absent. A test passes its own. */
  now?: (() => number) | undefined;
};
