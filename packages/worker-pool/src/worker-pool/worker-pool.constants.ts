/**
 * The bounds of the process's one pool: at most `maxWorkers` parses run at once in the whole
 * process, whatever the file formats, and `maxQueued` more wait their turn for at most
 * `queueWaitMs`. The wait must stay below the call budget of every job that has one (a format's
 * extension tests it against its own and the core's).
 */
export const WORKER_POOL_DEFAULTS = { maxWorkers: 2, maxQueued: 16, queueWaitMs: 5000 } as const;

/** The most keys a reader's negative cache of timeouts holds: few, since each is a costly file. */
export const TIMEOUT_CACHE_MAX_ENTRIES = 32;

/** A worker file's suffix: `.ts` when the code that names it runs from source, `.js` once built. */
export const SOURCE_SUFFIX = '.ts';
export const BUILT_SUFFIX = '.js';
