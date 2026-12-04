/** What `inspect` keeps about a file: short strings and numbers, at most eight of them. */
export type TextFileFacts = Record<string, string | number>;

/**
 * A file whose bytes passed the UTF-8 checks: the bytes after a byte order mark (a view, not a
 * copy), how it was encoded, and its length in UTF-16 code units.
 */
export type CheckedBytes = {
  body: Uint8Array;
  encoding: 'utf-8' | 'utf-8-bom';
  characters: number;
};

/** What reading delimited text found: the delimiter, the records (blank lines are not records) and the first one's columns. */
export type DelimitedShape = { delimiter: string; records: number; columns: number };

/** How a JSON scan ended. */
export type JsonScan = 'valid' | 'invalid' | 'too_deep';

/** A scanner for strict JSON (RFC 8259) that reads bytes and builds nothing: no string, no value. */
export type JsonScanner = {
  /**
   * Whether `bytes[start, end)` is exactly one JSON document, with whitespace around it. `end`
   * must be the end of the bytes or a line feed, which no token can hold: tokens are not read
   * past it. Duplicate keys, lone surrogate escapes and numbers too large for a double are valid,
   * as for `JSON.parse`; a nesting over `MAX_JSON_DEPTH` is `too_deep`.
   */
  scan(params: { bytes: Uint8Array; start: number; end: number }): JsonScan;
  /** How many items or members the top-level array or object of the last document held, as written. */
  entries(): number;
  /** The first byte of the last document that is not whitespace: what kind of value it is. */
  firstByte(): number;
};
