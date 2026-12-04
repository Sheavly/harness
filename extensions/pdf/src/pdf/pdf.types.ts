/** What the worker is asked to read: the caps are the caller's, so a test can shrink them. */
export type PdfWorkerLimits = { maxPages: number; maxChars: number; maxImagePixels: number };

/** What the worker is handed through `workerData`. */
export type PdfWorkerInput = { bytes: Uint8Array; limits: PdfWorkerLimits };

/**
 * How a parse ended, as the pool answers it. `ok` holds the raw text of the first pages read, and
 * the page count the document claims. Every other status is a failure the caller shows as the
 * type's fixed message, never as what the library said.
 */
export type PdfWorkerOutput =
  | { status: 'ok'; totalPages: number; pages: string[] }
  | { status: 'encrypted' }
  | { status: 'unreadable' }
  | { status: 'timeout' }
  | { status: 'memory' };

/** The pool's settings; `PDF_*` constants are the defaults and a test passes smaller ones. */
export type PdfPoolOptions = {
  maxWorkers: number;
  maxQueued: number;
  deadlineMs: number;
  limits: PdfWorkerLimits;
  /** The heap and stack a worker may use, as `worker_threads` `resourceLimits`. */
  resourceLimits: {
    maxOldGenerationSizeMb: number;
    maxYoungGenerationSizeMb: number;
    stackSizeMb: number;
  };
  /** The worker file; absent, the one beside this code (source or built). */
  workerUrl?: URL | undefined;
};

/** What the cache keeps for a file: its text form, or why it has none. Never a thrown error. */
export type PdfOutcome = { text: string } | { failure: 'encrypted' | 'unreadable' };

/** The facts a PDF keeps, from its bytes alone: the page count needs a parse and is in the text. */
export type PdfFacts = { version?: string; linearized?: string };
