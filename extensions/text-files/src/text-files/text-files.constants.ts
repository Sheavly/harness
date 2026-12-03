/** The type's name: `<extension>.<name>`, as the manifest declares it. */
export const TEXT_FILES_TYPE_NAME = 'text-files.text';

/** Text the model reads as written, and the types it reads as data. */
export const PROSE_MEDIA_TYPES = ['text/plain', 'text/markdown'] as const;
export const JSON_MEDIA_TYPE = 'application/json';
export const NDJSON_MEDIA_TYPE = 'application/x-ndjson';

/** The delimited-text media types and the delimiters a file of each may use (the first is the default). */
export const DELIMITERS_BY_MEDIA_TYPE: Readonly<Record<string, readonly string[]>> = {
  'text/csv': [',', ';', '\t', '|'],
  'text/tab-separated-values': ['\t'],
};

/** The name a delimiter is kept under in the facts. */
export const DELIMITER_NAMES: Readonly<Record<string, string>> = {
  ',': 'comma',
  ';': 'semicolon',
  '\t': 'tab',
  '|': 'pipe',
};

/** How many bytes are decoded, checked and (for a text form) yielded at a time. */
export const DECODE_CHUNK_BYTES = 1_048_576;

/** A JSON document nests at most this deep; a deeper one is refused rather than parsed. */
export const MAX_JSON_DEPTH = 128;

/** An NDJSON file holds at most this many records, each at most this many characters. */
export const MAX_NDJSON_RECORDS = 1_000_000;
export const MAX_NDJSON_LINE_CHARS = 4_194_304;

/**
 * Control characters that mark data as binary: any C0 control but tab, line feed, form feed and
 * carriage return (the C1 controls are left to the core presentation, which replaces them). The
 * escape character is taken out first, since terminal logs carry it and the core presentation
 * replaces it before the model reads it.
 */
export const BINARY_CONTROL_PATTERN = /(?![\t\n\f\r\u0080-\u009F])\p{Cc}/u;
export const ESCAPE_CHARACTER = '\u001B';

/** The first bytes of a UTF-16 (or UTF-32) file with a byte order mark. */
export const UTF16_BOMS: readonly (readonly number[])[] = [
  [0xff, 0xfe],
  [0xfe, 0xff],
];

/** The first bytes of a UTF-8 file with a byte order mark. */
export const UTF8_BOM: readonly number[] = [0xef, 0xbb, 0xbf];

/** Any line ending: CRLF, a lone CR or a lone LF. */
export const LINE_BREAK_PATTERN = /\r\n|\r|\n/gu;
