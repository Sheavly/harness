/** The byte that ends a line of a JSON Lines file. */
export const NEWLINE = 0x0a;

/** Bytes read at a time when looking backwards from the end of a file for its last newline. */
export const TAIL_BLOCK_BYTES = 64 * 1024;

/**
 * The error codes of a hard link the file system cannot make (FAT and exFAT, some network and bind
 * mounts, another device): `keepFileOnce` makes a copy instead. Any other failure is not this.
 */
export const LINK_UNSUPPORTED_CODES: readonly string[] = [
  'EPERM',
  'EXDEV',
  'ENOTSUP',
  'EOPNOTSUPP',
  'ENOSYS',
  'EMLINK',
];

/** The suffix of the file a copy is written to before it is renamed to its name. */
export const COPY_SUFFIX = '.copy';

/** The characters `writeNewJsonLog` collects before it writes them: a log is never held whole. */
export const NEW_LOG_BLOCK_CHARS = 64 * 1024;

/**
 * The longest line, in bytes, `readJsonLines` reads by default. A file with a longer stretch
 * and no newline (damaged, or planted) is refused instead of being held in memory whole. Well
 * above any entry the harness writes: tool output and pasted text are bounded long before this.
 */
export const MAX_LINE_CHARS = 32 * 1024 * 1024;
