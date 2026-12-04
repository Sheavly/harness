import { Worker } from 'node:worker_threads';
import { abortError } from './abort.utils.js';
import { WorkerPoolBusyError } from './worker-pool.errors.js';
import type { PoolFailure, WorkerJob, WorkerPoolOptions } from './worker-pool.types.js';

/** A job waiting for one of the workers, in the order it asked. */
type Waiter = { grant: () => void };

/**
 * Runs jobs, each in a worker thread of its own, at most `maxWorkers` at a time, the rest in a
 * first-come queue of at most `maxQueued` that waits at most `queueWaitMs`. A worker lives for
 * one job and is terminated when it answers, when its deadline passes or when the caller's signal
 * aborts, so a parser that loops or a document that fills memory costs that one job and never the
 * server. A worker gets a heap limit and an empty environment, and is handed only the job's
 * `workerData`.
 *
 * The pool knows no file format: each job names its worker file, limits and the check of what the
 * worker posts. The pool is state with a lifecycle, and meant to be ONE per process shared by
 * every kind of job (`maxWorkers` is then the most workers the process runs): whoever creates it
 * closes it.
 */
export class WorkerPool {
  readonly #options: WorkerPoolOptions;
  readonly #live = new Set<Worker>();
  readonly #queue: Waiter[] = [];
  #running = 0;
  #closed = false;

  constructor(options: WorkerPoolOptions) {
    this.#options = options;
  }

  /** How many workers are alive now: a test's way to see that none is left behind. */
  get liveWorkers(): number {
    return this.#live.size;
  }

  /**
   * Runs `job` in a worker. Resolves with how it ended (a failure is a status, never a
   * rejection); rejects with the signal's reason (an `Error`) when `signal` aborts, and with a
   * `WorkerPoolBusyError` when the queue is full, the wait for a worker passes `queueWaitMs` or
   * the pool is closed. The worker's deadline is the job's, or what is left of its `budgetMs`
   * after the wait, if less.
   */
  async run<Output extends { status: string }>(params: {
    job: WorkerJob<Output>;
    signal: AbortSignal;
  }): Promise<Output | PoolFailure> {
    const { job, signal } = params;
    const askedAt = performance.now();

    signal.throwIfAborted();
    await this.#acquire(signal);

    try {
      // A slot granted after an abort or a close must not start a worker.
      signal.throwIfAborted();

      if (this.#closed) throw new WorkerPoolBusyError();

      const budgetMs = job.budgetMs ?? Number.POSITIVE_INFINITY;
      const deadlineMs = Math.min(job.deadlineMs, budgetMs - (performance.now() - askedAt));

      if (deadlineMs <= 0) return { status: 'timeout' };

      return await this.#runInWorker({ job, signal, deadlineMs });
    } finally {
      this.#release();
    }
  }

  /** Stops every worker and every waiting job; later `run` calls are refused. */
  async close(): Promise<void> {
    this.#closed = true;

    for (const waiter of this.#queue.splice(0)) waiter.grant();

    await Promise.all([...this.#live].map((worker) => worker.terminate()));
  }

  async #acquire(signal: AbortSignal): Promise<void> {
    if (this.#closed) throw new WorkerPoolBusyError();

    if (this.#running < this.#options.maxWorkers) {
      this.#running += 1;

      return;
    }

    if (this.#queue.length >= this.#options.maxQueued) throw new WorkerPoolBusyError();

    await new Promise<void>((resolve, reject) => {
      const stopWaiting = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      };
      const leaveQueue = () => {
        stopWaiting();
        this.#queue.splice(this.#queue.indexOf(waiter), 1);
      };
      const waiter: Waiter = {
        grant: () => {
          stopWaiting();
          resolve();
        },
      };
      const onAbort = () => {
        leaveQueue();
        reject(abortError(signal));
      };
      // A wait is bounded so a caller with its own deadline is answered, not left to be cut off.
      const timer = setTimeout(() => {
        leaveQueue();
        reject(new WorkerPoolBusyError());
      }, this.#options.queueWaitMs);

      this.#queue.push(waiter);
      signal.addEventListener('abort', onAbort, { once: true });
    });

    // A closed pool wakes its waiters so they are not left hanging, and they must not start.
    if (this.#closed) throw new WorkerPoolBusyError();
  }

  /** Hands the slot to the first waiter, or frees it. */
  #release(): void {
    const next = this.#queue.shift();

    if (next) next.grant();
    else this.#running -= 1;
  }

  #runInWorker<Output extends { status: string }>(params: {
    job: WorkerJob<Output>;
    signal: AbortSignal;
    deadlineMs: number;
  }): Promise<Output | PoolFailure> {
    const { job, signal, deadlineMs } = params;

    return new Promise((resolve, reject) => {
      const worker = new Worker(job.workerUrl, {
        // Copied, not transferred: a transfer would detach the buffer under a view the caller owns.
        workerData: job.workerData,
        resourceLimits: job.resourceLimits,
        // The worker sees none of the server's environment, and what it prints is dropped.
        env: {},
        stdout: true,
        stderr: true,
      });
      let settled = false;

      worker.stdout.resume();
      worker.stderr.resume();
      this.#live.add(worker);

      // The slot is released only after the worker is gone, so the number of live workers never
      // passes `maxWorkers`, even for a job that is ending.
      const finish = (settle: () => void) => {
        if (settled) return;

        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        void worker.terminate().finally(() => {
          this.#live.delete(worker);
          settle();
        });
      };
      const onAbort = () => finish(() => reject(abortError(signal)));
      const timer = setTimeout(() => finish(() => resolve({ status: 'timeout' })), deadlineMs);

      signal.addEventListener('abort', onAbort, { once: true });
      // A check that throws is a bug in the job, not a verdict on the file: it rejects the run.
      worker.once('message', (value: unknown) =>
        finish(() => {
          Promise.resolve()
            .then(() => job.parseOutput(value))
            .then(resolve, reject);
        }),
      );
      // A worker that crashes, is cut off or sends what cannot be read says nothing about the file
      // (`failed`, never kept); only the parser's own verdict, posted as a message, does.
      worker.once('error', (caughtError: NodeJS.ErrnoException) =>
        finish(() =>
          resolve({
            status: caughtError.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'failed',
          }),
        ),
      );
      worker.once('messageerror', () => finish(() => resolve({ status: 'failed' })));
      // After an answer `finish` has settled already, so the exit that follows changes nothing.
      worker.once('exit', () => finish(() => resolve({ status: 'failed' })));
    });
  }
}
