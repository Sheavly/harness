import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { PDF_CALL_BUDGET_MS, PDF_FAILURE_CACHEABLE } from './pdf.constants.js';
import type {
  PdfCacheableFailure,
  PdfFailureStatus,
  PdfOutcome,
  PdfRead,
  PdfWorkerOutput,
} from './pdf.types.js';
import { abortError } from './pdf-abort.utils.js';
import type { PdfTextCache } from './pdf-cache.service.js';
import type { PdfWorkerPool } from './pdf-pool.service.js';
import { renderPdfText } from './pdf-text.utils.js';

/** One parse that callers of the same bytes share, and how many of them still wait for it. */
type SharedParse = {
  key: string;
  controller: AbortController;
  waiters: number;
  settled: boolean;
  promise: Promise<PdfRead>;
};

function isCacheable(status: PdfFailureStatus): status is PdfCacheableFailure {
  return PDF_FAILURE_CACHEABLE[status];
}

/** What a finished parse means for the file: what holds for it (kept), or `retry`. */
function readOf(output: PdfWorkerOutput): PdfRead {
  if (output.status === 'ok') {
    return { text: renderPdfText({ totalPages: output.totalPages, pages: output.pages }) };
  }

  return isCacheable(output.status) ? { failure: output.status } : { retry: true };
}

/**
 * Reads PDFs through one pool and one cache, shared by everything that holds it: the app creates
 * one per process and gives it to every harness's `pdf` extension, so the whole process runs at
 * most the pool's workers however many conversations hold a PDF. Only what says something about
 * the file is kept (a text, `encrypted`, `unreadable`): a deadline, the memory limit, a crashed
 * worker or a full queue (`retry`) is not, so the next call tries again. Callers that ask for the
 * same bytes (same SHA-256) at the same time share one parse; each keeps its own signal, and the
 * parse is stopped (its worker terminated) only when the last one that waits for it aborts.
 *
 * The cache is per process: how long a call takes shows whether the same bytes were read lately.
 */
export class PdfReader {
  readonly #pool: PdfWorkerPool;
  readonly #cache: PdfTextCache;
  readonly #inFlight = new Map<string, SharedParse>();

  constructor(params: { pool: PdfWorkerPool; cache: PdfTextCache }) {
    this.#pool = params.pool;
    this.#cache = params.cache;
  }

  /** How many parses are in flight now: a test's way to see that callers share one. */
  get inFlight(): number {
    return this.#inFlight.size;
  }

  /**
   * What reading `bytes`, whose SHA-256 is `key`, gives. Rejects with `signal`'s reason when it
   * aborts; a full queue, a wait that passed its bound and a closed pool are `retry`.
   */
  async read(params: { key: string; bytes: Uint8Array; signal: AbortSignal }): Promise<PdfRead> {
    const { key, bytes, signal } = params;

    signal.throwIfAborted();

    const kept: PdfOutcome | undefined = this.#cache.get(key);

    if (kept) return kept;

    const parse = this.#inFlight.get(key) ?? this.#startParse({ key, bytes });

    return await this.#join({ parse, signal });
  }

  /** Stops every parse of the pool and refuses later ones; whoever created the reader calls it. */
  async close(): Promise<void> {
    await this.#pool.close();
  }

  #startParse(params: { key: string; bytes: Uint8Array }): SharedParse {
    const { key, bytes } = params;
    const controller = new AbortController();
    const promise = this.#pool
      .run({ bytes, signal: controller.signal, budgetMs: PDF_CALL_BUDGET_MS })
      .then(
        (output) => {
          const outcome = readOf(output);

          if (!('retry' in outcome)) this.#cache.set({ key, outcome });

          return outcome;
        },
        (caughtError: unknown): PdfRead => {
          // A queue that is full, a wait that was too long, a closed pool: not about the file.
          if (caughtError instanceof AttachmentError && caughtError.reason === 'unavailable') {
            return { retry: true };
          }

          throw caughtError;
        },
      );
    const parse: SharedParse = { key, controller, waiters: 0, settled: false, promise };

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

  /** Drops `parse` from the shared ones, unless a newer parse of the same bytes took its place. */
  #forget(parse: SharedParse): void {
    if (this.#inFlight.get(parse.key) === parse) this.#inFlight.delete(parse.key);
  }

  /** Waits for a shared parse under the caller's own signal; the last waiter to abort stops the parse. */
  #join(params: { parse: SharedParse; signal: AbortSignal }): Promise<PdfRead> {
    const { parse, signal } = params;

    parse.waiters += 1;

    return new Promise<PdfRead>((resolve, reject) => {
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
