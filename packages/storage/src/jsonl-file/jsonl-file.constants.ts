/** The byte that ends a line of a JSON Lines file. */
export const NEWLINE = 0x0a;

/** Bytes read at a time when looking backwards from the end of a file for its last newline. */
export const TAIL_BLOCK_BYTES = 64 * 1024;

/** The characters `writeNewJsonLog` collects before it writes them: a log is never held whole. */
export const NEW_LOG_BLOCK_CHARS = 64 * 1024;

/**
 * The longest line, in bytes, `readJsonLines` reads by default. A file with a longer stretch
 * and no newline (damaged, or planted) is refused instead of being held in memory whole. Well
 * above any entry the harness writes: tool output and pasted text are bounded long before this.
 */
export const MAX_LINE_CHARS = 32 * 1024 * 1024;
