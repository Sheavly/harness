import { Worker } from 'node:worker_threads';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { BUILT_SUFFIX, PDF_BUSY_MESSAGE, PDF_WORKER_FILE, SOURCE_SUFFIX } from './pdf.constants.js';
import { abortError } from './pdf-abort.utils.js';
import { parseWorkerOutput } from './pdf-output.validator.js';
import type { PdfPoolOptions, PdfWorkerInput, PdfWorkerOutput } from './pdf.types.js';

/** A parse waiting for one of the workers, in the order it asked. */
type Waiter = { grant: () => void };

/** The worker file beside this code: the `.ts` source when this runs from source, else the built `.js`. */
function siblingWorkerUrl(): URL {
  const suffix = import.meta.url.endsWith(SOURCE_SUFFIX) ? SOURCE_SUFFIX : BUILT_SUFFIX;

  return new URL(`${PDF_WORKER_FILE}${suffix}`, import.meta.url);
}

/**
 * Runs PDF parses, each in a worker thread of its own, at most `maxWorkers` at a time, the rest in
 * a first-come queue of at most `maxQueued` that waits at most `queueWaitMs`. A worker lives for
 * one parse and is terminated when it answers, when its deadline passes or when the caller's
 * signal aborts, so a parser that loops or a document that fills memory costs that one parse and
 * never the server. A worker gets a heap limit and an empty environment, and is handed only the
 * bytes.
 *
 * The pool is state with a lifecycle, and meant to be one per process (`maxWorkers` is then the
 * most workers the process runs): whoever creates it closes it. An extension given no pool
 * creates its own and closes that one when it deactivates.
 */
export class PdfWorkerPool {
  readonly #options: PdfPoolOptions;
  readonly #live = new Set<Worker>();
  readonly #queue: Waiter[] = [];
  #running = 0;
  #closed = false;

  constructor(options: PdfPoolOptions) {
    this.#options = options;
  }

  /** How many workers are alive now: a test's way to see that none is left behind. */
  get liveWorkers(): number {
    return this.#live.size;
  }

  /**
   * Parses `bytes` in a worker. Resolves with how it ended (a failure is a status, never a
   * rejection); rejects with the signal's reason (an `Error`) when `signal` aborts, and with an
   * `AttachmentError` `unavailable` when the queue is full, the wait for a worker passes
   * `queueWaitMs` or the pool is closed. `budgetMs` is all the time the caller has from now: the
   * worker's deadline is the pool's, or what is left of that budget after the wait, if less.
   */
  async run(params: {
    bytes: Uint8Array;
    signal: AbortSignal;
    budgetMs?: number;
  }): Promise<PdfWorkerOutput> {
    const { bytes, signal, budgetMs = Number.POSITIVE_INFINITY } = params;
    const askedAt = performance.now();

    signal.throwIfAborted();
    await this.#acquire(signal);

    try {
      // A slot granted after an abort or a close must not start a worker.
      signal.throwIfAborted();

      if (this.#closed) throw this.#busy();

      const deadlineMs = Math.min(
        this.#options.deadlineMs,
        budgetMs - (performance.now() - askedAt),
      );

      if (deadlineMs <= 0) return { status: 'timeout' };

      return await this.#parseInWorker({ bytes, signal, deadlineMs });
    } finally {
      this.#release();
    }
  }

  /** Stops every worker and every waiting parse; later `run` calls are refused. */
  async close(): Promise<void> {
    this.#closed = true;

    for (const waiter of this.#queue.splice(0)) waiter.grant();

    await Promise.all([...this.#live].map((worker) => worker.terminate()));
  }

  #busy(): AttachmentError {
    return new AttachmentError({ reason: 'unavailable', message: PDF_BUSY_MESSAGE });
  }

  async #acquire(signal: AbortSignal): Promise<void> {
    if (this.#closed) throw this.#busy();

    if (this.#running < this.#options.maxWorkers) {
      this.#running += 1;

      return;
    }

    if (this.#queue.length >= this.#options.maxQueued) throw this.#busy();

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
        reject(this.#busy());
      }, this.#options.queueWaitMs);

      this.#queue.push(waiter);
      signal.addEventListener('abort', onAbort, { once: true });
    });

    // A closed pool wakes its waiters so they are not left hanging, and they must not start.
    if (this.#closed) throw this.#busy();
  }

  /** Hands the slot to the first waiter, or frees it. */
  #release(): void {
    const next = this.#queue.shift();

    if (next) next.grant();
    else this.#running -= 1;
  }

  #parseInWorker(params: {
    bytes: Uint8Array;
    signal: AbortSignal;
    deadlineMs: number;
  }): Promise<PdfWorkerOutput> {
    const { bytes, signal, deadlineMs } = params;
    const { limits, resourceLimits, workerUrl = siblingWorkerUrl() } = this.#options;
    const input: PdfWorkerInput = { bytes, limits };

    return new Promise((resolve, reject) => {
      const worker = new Worker(workerUrl, {
        // Copied, not transferred: a transfer would detach the buffer under a view the caller owns.
        workerData: input,
        resourceLimits,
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
      // passes `maxWorkers`, even for a parse that is ending.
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
      worker.once('message', (value: unknown) =>
        finish(() => resolve(parseWorkerOutput({ value, limits }))),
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
