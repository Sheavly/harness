/** The lines a live log keeps when its `tail` is absent. */
export const DEFAULT_LIVE_TAIL = 200;

/** How a bound log treats colour when its `ansi` is absent: the styles are removed. */
export const DEFAULT_LIVE_ANSI = 'strip';

/**
 * The most sources one runtime reads at once. A source asked for past it is `unavailable`, so a
 * view that binds many nodes cannot open as many subscriptions.
 */
export const MAX_LIVE_SOURCES = 16;

/**
 * The most chunks the runtime reads from a source before it yields to the event loop, so a source
 * that always has the next chunk ready cannot hold it for ever.
 */
export const CHUNKS_PER_TURN = 256;

/**
 * The most characters (UTF-16 units) the lines a live log keeps hold together: the oldest lines go
 * first, so a tail of very long lines cannot grow past it however large `tail` is.
 */
export const MAX_LIVE_BUFFER_CHARS = 524_288;

/**
 * The most characters one line keeps. What follows on the same line, up to its newline, is
 * dropped, so a stream with no newline cannot grow a line without bound.
 */
export const MAX_LIVE_LINE_CHARS = 16_384;

/**
 * The most bytes of one chunk the decoder reads. A larger chunk keeps its last bytes: the tail is
 * what a log shows, and the first bytes would be pushed out of the buffer anyway.
 */
export const MAX_LIVE_CHUNK_BYTES = 1_048_576;

/** Past this many dropped lines at the front of the buffer, it is compacted (a copy is linear). */
export const COMPACT_AFTER = 1024;

/** The line break the decoded text is split on; a lone carriage return stays in the line. */
export const LIVE_LINE_BREAK = '\n';
