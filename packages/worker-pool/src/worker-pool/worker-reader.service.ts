import { abortError } from './abort.utils.js';
import { TimeoutCache } from './timeout-cache.service.js';
import { TIMEOUT_CACHE_MAX_ENTRIES } from './worker-pool.constants.js';
import { WorkerPoolBusyError } from './worker-pool.errors.js';
import type { WorkerPool } from './worker-pool.service.js';
import type { PoolFailure, WorkerRead, WorkerReaderOptions } from './worker-pool.types.js';

/** One parse that callers of the same bytes share, and how many of them still wait for it. */
type SharedParse<Outcome> = {
  key: string;
  controller: AbortController;
  waiters: number;
  settled: boolean;
  promise: Promise<WorkerRead<Outcome>>;
};

/**
 * Reads one kind of file through a shared pool and a cache of its own. Only what says something
 * about the file is kept (what `conclude` returns as an outcome): a deadline, the memory limit, a
 * crashed worker or a full queue (`retry`) is not, so the next call tries again. Callers that ask
 * for the same bytes (same SHA-256 `key`) at the same time share one parse; each keeps its own
 * signal, and the parse is stopped (its worker terminated) only when the last one that waits for
 * it aborts. A format may opt in (`cacheTimeoutMs`) to remembering a deadline for a short time, so
 * a costly file is not retried on every call; that memory is separate from the cache and expires.
 *
 * The cache is per reader and per process: how long a call takes shows whether the same bytes were
 * read lately.
 */
export class WorkerReader<Input, Output extends { status: string }, Outcome extends object> {
  readonly #options: WorkerReaderOptions<Input, Output, Outcome>;
  readonly #inFlight = new Map<string, SharedParse<Outcome>>();

  readonly #timeouts: TimeoutCache<WorkerRead<Outcome>> | undefined;

  constructor(options: WorkerReaderOptions<Input, Output, Outcome>) {
    this.#options = options;

    if (options.cacheTimeoutMs !== undefined && options.cacheTimeoutMs > 0) {
      this.#timeouts = new TimeoutCache({
        ttlMs: options.cacheTimeoutMs,
        maxEntries: TIMEOUT_CACHE_MAX_ENTRIES,
        now: options.now ?? (() => performance.now()),
      });
    }
  }

  /** How many parses are in flight now: a test's way to see that callers share one. */
  get inFlight(): number {
    return this.#inFlight.size;
  }

  /** The pool this reader runs on, which every reader built over it shares. */
  get pool(): WorkerPool {
    return this.#options.pool;
  }

  /**
   * What reading `input`, whose SHA-256 is `key`, gives. Rejects with `signal`'s reason when it
   * aborts; a full queue, a wait that passed its bound and a closed pool are `retry`.
   */
  async read(params: {
    key: string;
    input: Input;
    signal: AbortSignal;
  }): Promise<WorkerRead<Outcome>> {
    const { key, input, signal } = params;

    signal.throwIfAborted();

    const kept = this.#options.cache.get(key);

    if (kept) return kept;

    // A timeout seen lately is answered as it was, without a worker, until its time to live is up.
    const timedOut = this.#timeouts?.get(key);

    if (timedOut) return timedOut;

    const parse = this.#inFlight.get(key) ?? this.#startParse({ key, input });

    return await this.#join({ parse, signal });
  }

  /**
   * Stops every parse of the pool and refuses later ones: the pool is shared, so this ends the
   * jobs of every reader over it. Whoever created the pool calls it, once, when the process ends.
   */
  async close(): Promise<void> {
    await this.#options.pool.close();
  }

  #startParse(params: { key: string; input: Input }): SharedParse<Outcome> {
    const { key, input } = params;
    const { pool, cache, jobFor, conclude } = this.#options;
    const controller = new AbortController();
    const promise = pool.run({ job: jobFor(input), signal: controller.signal }).then(
      (output) => {
        const read = conclude(output);

        if (!('retry' in read)) cache.set({ key, outcome: read });

        this.#noteTimeout({ key, output, read });

        return read;
      },
      (caughtError: unknown): WorkerRead<Outcome> => {
        // A queue that is full, a wait that was too long, a closed pool: not about the file.
        if (caughtError instanceof WorkerPoolBusyError) return { retry: true };

        throw caughtError;
      },
    );
    const parse: SharedParse<Outcome> = { key, controller, waiters: 0, settled: false, promise };

    this.#inFlight.set(key, parse);

    // Both ways of ending clean up; the rejection itself reaches the callers that wait (each
    // `#join` handles it), so this chain has nothing to report.
    const done = () => {
      parse.settled = true;
      this.#forget(parse);
    };

    promise.then(done, done);

    return parse;
  }

  /**
   * Remembers a read that ended in the job's own deadline for the short time the format asked, and
   * forgets the key on any other answer. An abort rejects before it gets here, so it is never kept.
   */
  #noteTimeout(params: { key: string; output: Output | PoolFailure; read: WorkerRead<Outcome> }) {
    const { key, output, read } = params;

    if (!this.#timeouts) return;

    const hitDeadline = output.status === 'timeout' && !('cutByBudget' in output);

    if (hitDeadline && 'retry' in read) this.#timeouts.remember({ key, value: read });
    else this.#timeouts.forget(key);
  }

  /** Drops `parse` from the shared ones, unless a newer parse of the same bytes took its place. */
  #forget(parse: SharedParse<Outcome>): void {
    if (this.#inFlight.get(parse.key) === parse) this.#inFlight.delete(parse.key);
  }

  /** Waits for a shared parse under the caller's own signal; the last waiter to abort stops the parse. */
  #join(params: {
    parse: SharedParse<Outcome>;
    signal: AbortSignal;
  }): Promise<WorkerRead<Outcome>> {
    const { parse, signal } = params;

    parse.waiters += 1;

    return new Promise<WorkerRead<Outcome>>((resolve, reject) => {
      const leave = () => {
        signal.removeEventListener('abort', onAbort);
        parse.waiters -= 1;

        if (parse.waiters > 0 || parse.settled) return;

        // Gone from the shared ones at once: a caller that arrives now must not join a parse that
        // is being stopped, and gets a new one.
        this.#forget(parse);
        parse.controller.abort(signal.reason);
      };
      const onAbort = () => {
        leave();
        reject(abortError(signal));
      };

      signal.addEventListener('abort', onAbort, { once: true });
      parse.promise.then(
        (read) => {
          signal.removeEventListener('abort', onAbort);
          resolve(read);
        },
        (caughtError: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(caughtError instanceof Error ? caughtError : abortError(signal));
        },
      );
    });
  }
}
