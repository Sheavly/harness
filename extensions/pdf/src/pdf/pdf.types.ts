import type { OutcomeCache } from '@sheavly/worker-pool/worker-pool/outcome-cache.service';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import type {
  WorkerRead,
  WorkerResourceLimits,
} from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import type { WorkerReader } from '@sheavly/worker-pool/worker-pool/worker-reader.service';
import type { PDF_FAILURE_CACHEABLE } from './pdf.constants.js';

/** What the worker is asked to read: the caps are the caller's, so a test can shrink them. */
export type PdfWorkerLimits = { maxPages: number; maxChars: number; maxImagePixels: number };

/** What the worker is handed through `workerData`. */
export type PdfWorkerInput = { bytes: Uint8Array; limits: PdfWorkerLimits };

/** Every way a parse fails; `PDF_FAILURE_CACHEABLE` says which say something about the file. */
export type PdfFailureStatus = keyof typeof PDF_FAILURE_CACHEABLE;

/**
 * How a parse ended, as the pool answers it. `ok` holds the raw text of the first pages read, and
 * the page count the document claims. Every other status is a failure the caller shows as the
 * type's fixed message, never as what the library said. `encrypted` and `unreadable` are the
 * parser's verdict on the file; `timeout`, `memory` and `failed` (a worker that crashed, left or
 * sent what could not be read) are about this attempt.
 */
export type PdfWorkerOutput =
  { status: 'ok'; totalPages: number; pages: string[] } | { status: PdfFailureStatus };

/**
 * What a PDF reader is made with besides the shared pool: `PDF_*` constants are the defaults and a
 * test passes smaller ones.
 */
export type PdfReaderSettings = {
  /** The pool the reader runs on, shared with every other reader of the process; absent, its own. */
  pool?: WorkerPool | undefined;
  deadlineMs?: number | undefined;
  limits?: PdfWorkerLimits | undefined;
  resourceLimits?: WorkerResourceLimits | undefined;
  /** The worker file; absent, the one beside this code (source or built). */
  workerUrl?: URL | undefined;
  /** The text results the cache keeps, in all; absent, the production bound. */
  cache?: OutcomeCache<PdfOutcome> | undefined;
  /** How long a deadline is remembered, in ms; absent, `PDF_CACHE_TIMEOUT_MS`; 0 turns it off. */
  cacheTimeoutMs?: number | undefined;
};

/** What the cache keeps for a file: its text form, or why it has none. Never a thrown error. */
export type PdfOutcome = { text: string } | { failure: PdfCacheableFailure };

/** The failures that say something about the file (`PDF_FAILURE_CACHEABLE` true): the ones kept. */
export type PdfCacheableFailure = {
  [Status in PdfFailureStatus]: (typeof PDF_FAILURE_CACHEABLE)[Status] extends true
    ? Status
    : never;
}[PdfFailureStatus];

/** What a read of a file gives: an outcome that holds for the file, or `retry` for one that does not. */
export type PdfRead = WorkerRead<PdfOutcome>;

/** The reader of PDFs: the shared reader over the pool, with the PDF worker and its cache. */
export type PdfReader = WorkerReader<Uint8Array, PdfWorkerOutput, PdfOutcome>;

/**
 * What an app may choose for the extension. `reader` is the process's one reader (`createPdfReader`):
 * every extension given it shares its workers and cache, and the app that made it closes it. Absent,
 * the extension makes its own and closes it when it deactivates (a test, a one-run app).
 */
export type PdfExtensionOptions = { reader?: PdfReader | undefined };

/** The facts a PDF keeps, from its bytes alone: the page count needs a parse and is in the text. */
export type PdfFacts = { version?: string; linearized?: string };
