/** The type's name: `<extension>.<name>`, as the manifest declares it. */
export const PDF_TYPE_NAME = 'pdf.document';

/** The one media type the type takes. */
export const PDF_MEDIA_TYPES = ['application/pdf'] as const;

/** The bytes a PDF starts with, and the marker that ends it. */
export const PDF_HEADER = '%PDF-';
export const PDF_EOF_MARKER = '%%EOF';

/** The header must start within this many bytes (the specification's own tolerance is 1024). */
export const PDF_HEADER_WINDOW_BYTES = 1024;

/** Trailing garbage after the last `%%EOF` up to this many bytes is tolerated, as readers do. */
export const PDF_EOF_WINDOW_BYTES = 8192;

/**
 * `/Encrypt` is looked for only in the dictionary of the last trailer (or of the cross-reference
 * stream the last `startxref` points at, or the first-page trailer of a linearized file), never
 * anywhere else in the bytes: the last `startxref` is found in the last `PDF_ENCRYPT_WINDOW_BYTES`
 * and the dictionary in the `PDF_TRAILER_WINDOW_BYTES` before it. The worker's password error
 * decides in the end; this is a cheap hint.
 */
export const PDF_ENCRYPT_WINDOW_BYTES = 16_384;
export const PDF_TRAILER_WINDOW_BYTES = 8192;
export const PDF_ENCRYPT_KEY = '/Encrypt';
export const PDF_STARTXREF_KEY = 'startxref';
export const PDF_TRAILER_KEY = 'trailer';
export const PDF_XREF_STREAM_KEY = '/XRef';
export const PDF_OBJECT_KEY = 'obj';
export const PDF_STREAM_KEY = 'stream';

/** The marker of a linearized ("fast web view") file, which the specification puts in its first 1024 bytes. */
export const PDF_LINEARIZED_KEY = '/Linearized';

/** The version after the header: `1.7`, `2.0`. */
export const PDF_VERSION_PATTERN = /^\d\.\d/u;

/** The errors `inspect` throws. They go to the person who attached the file. */
export const PDF_NO_HEADER_MESSAGE =
  'This is not a PDF: there is no %PDF- header in its first 1024 bytes.';
export const PDF_NO_EOF_MESSAGE =
  'This PDF is cut short or damaged: it has no %%EOF marker at its end. Attach a complete copy.';
export const PDF_ENCRYPTED_MESSAGE =
  'This PDF is password protected (encrypted), so it cannot be read. Remove the protection and attach it again.';

/** What a text form that fails says. It never holds anything the library or the file said. */
export const PDF_UNREADABLE_MESSAGE = 'Could not read this PDF.';

/**
 * Whether a failure says something about the file, so it may be kept: the parser's own verdict
 * does (`encrypted`, `unreadable`); a deadline, the memory limit, a crashed or unreadable worker
 * do not, so the next call tries again.
 */
export const PDF_FAILURE_CACHEABLE = {
  encrypted: true,
  unreadable: true,
  timeout: false,
  memory: false,
  failed: false,
} as const;

/** Pages read from one PDF: a longer document shows its first pages and says so. */
export const PDF_MAX_PAGES = 200;

/**
 * The most characters extracted, and one more than the core keeps. It must stay at least the
 * core's `MAX_ATTACHMENT_TEXT_CHARS` (2,000,000), which cuts whatever is longer: the extra
 * character is what makes the core see a text longer than its cap and write its cut note.
 */
export const PDF_TEXT_MAX_CHARS = 2_000_000;

/** A page's image may state at most this many pixels (about 16 megapixels) before it is not decoded. */
export const PDF_MAX_IMAGE_PIXELS = 16_777_216;

/**
 * The core gives a text form `TEXT_FORM_TIMEOUT_MS` (10,000) and then aborts it, which is not
 * importable here, so these literals are kept in step with it by a test. A request waits for a
 * worker at most the shared pool's `queueWaitMs` (`WORKER_POOL_DEFAULTS`), then answers busy; a
 * parse is ended after `PDF_DEADLINE_MS` or what is left of `PDF_CALL_BUDGET_MS` (the core's time
 * less a margin for hashing and rendering) after the wait, whichever is less: so the answer always
 * comes before the core's abort. The pool's worst case memory is in the worker-pool design: each
 * worker is limited by `PDF_WORKER_LIMITS`, and its ArrayBuffers (inflated streams, images) are
 * bounded only by the deadline.
 */
export const PDF_DEADLINE_MS = 8000;
export const PDF_CALL_BUDGET_MS = 9000;

/** The memory a worker's JavaScript heap may use, in MiB; past it the worker is stopped, not the server. */
export const PDF_WORKER_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  stackSizeMb: 4,
} as const;

/** The file of the worker, without its suffix: `.ts` when this code runs from source, `.js` built. */
export const PDF_WORKER_FILE = './pdf-extract-worker.helper';

/** The text results kept so a conversation that holds a PDF does not parse it on every model call. */
export const PDF_CACHE_MAX_ENTRIES = 16;
export const PDF_CACHE_MAX_CHARS = 8_000_000;

/** How long (ms) a read that hit `PDF_DEADLINE_MS` is answered again without a worker, so a costly PDF is not retried on every model call. */
export const PDF_CACHE_TIMEOUT_MS = 60_000;

/** Runs of these inside a line collapse to one space; a line's trailing ones go. */
export const HORIZONTAL_SPACE_PATTERN = /[^\S\n]+/gu;
export const BLANK_LINES_PATTERN = /\n{3,}/gu;
export const LINE_END_PATTERN = /\r\n?/gu;

/** A page's own line that looks like a page marker (`--- page 3 of 12 ---`) is indented so it cannot pass for one. */
export const FORGED_MARKER_PATTERN = /(?<![^\n])([^\S\n]*---[^\S\n]*page\b[^\n]*)/giu;
export const FORGED_MARKER_PREFIX = '  ';
