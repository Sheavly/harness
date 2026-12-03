/** What `inspect` keeps about a file: short strings and numbers, at most eight of them. */
export type TextFileFacts = Record<string, string | number>;

/** A file whose bytes passed the UTF-8 checks: its text without a byte order mark, and how it was encoded. */
export type DecodedText = { text: string; encoding: 'utf-8' | 'utf-8-bom' };

/** What reading delimited text found: the delimiter, the records (blank lines are not records) and the first one's columns. */
export type DelimitedShape = { delimiter: string; records: number; columns: number };
