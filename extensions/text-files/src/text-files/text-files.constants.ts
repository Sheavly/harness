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

/** A JSON document nests at most this deep; a deeper one is refused. */
export const MAX_JSON_DEPTH = 128;

/** An NDJSON file holds at most this many records, each at most this many bytes. */
export const MAX_NDJSON_RECORDS = 1_000_000;
export const MAX_NDJSON_LINE_BYTES = 4_194_304;

/** How many bytes of a delimited file's start are read to pick its delimiter. */
export const DELIMITER_DETECTION_BYTES = 65_536;

/**
 * The most characters `toText` returns, and one more than the core keeps. It must stay at least
 * the core's `MAX_ATTACHMENT_TEXT_CHARS` (2,000,000), which cuts whatever is longer: the extra
 * character is what makes the core see a text longer than its cap and write its cut note. A test
 * reads the core's behaviour to hold the two together.
 */
export const TEXT_FORM_MAX_CHARS = 2_000_000;

/** The bytes the checks read as ASCII: control codes, delimiters and JSON's punctuation. */
export const BYTE_NUL = 0x00;
export const BYTE_TAB = 0x09;
export const BYTE_LINE_FEED = 0x0a;
export const BYTE_CARRIAGE_RETURN = 0x0d;
export const BYTE_SPACE = 0x20;

/**
 * The control bytes (below the space) that text has, one bit each: tab (9), line feed (10), form
 * feed (12), carriage return (13) and escape (27), which terminal logs carry and the core
 * presentation replaces. Every other one marks binary data.
 */
export const TEXT_CONTROL_BITS = 0x0800_3600;
export const BYTE_QUOTE = 0x22;
export const BYTE_DELETE = 0x7f;

/** The UTF-8 lead and continuation bytes a character count tells apart. */
export const UTF8_CONTINUATION_MASK = 0xc0;
export const UTF8_CONTINUATION_BITS = 0x80;
export const UTF8_FOUR_BYTE_LEAD = 0xf0;

/** The bytes of JSON's punctuation and number grammar, as the scan reads them. */
export const JSON_LEFT_BRACKET = 0x5b;
export const JSON_RIGHT_BRACKET = 0x5d;
export const JSON_LEFT_BRACE = 0x7b;
export const JSON_RIGHT_BRACE = 0x7d;
export const JSON_COMMA = 0x2c;
export const JSON_COLON = 0x3a;
export const JSON_BACKSLASH = 0x5c;
export const JSON_MINUS = 0x2d;
export const JSON_PLUS = 0x2b;
export const JSON_DOT = 0x2e;
export const JSON_ZERO = 0x30;
export const JSON_NINE = 0x39;
export const JSON_LOWER_E = 0x65;
export const JSON_UPPER_E = 0x45;
export const JSON_UNICODE_ESCAPE = 0x75;

/** The bytes that may follow a backslash for a one-character escape: `"` `\` `/` `b` `f` `n` `r` `t`. */
export const JSON_SIMPLE_ESCAPES: readonly number[] = [
  0x22, 0x5c, 0x2f, 0x62, 0x66, 0x6e, 0x72, 0x74,
];

/** The hexadecimal digits of a `\u` escape. */
export const JSON_ESCAPE_HEX_DIGITS = 4;

/** The literals JSON has, by their first byte (`t`, `f`, `n`). */
export const JSON_LITERALS: Readonly<Record<number, string>> = {
  0x74: 'true',
  0x66: 'false',
  0x6e: 'null',
};

/** Where a step of a JSON scan went when it is not an index to go on from: invalid, over, or too deep. */
export const JSON_STEP_INVALID = -1;
export const JSON_STEP_DONE = -2;
export const JSON_STEP_TOO_DEEP = -3;

/** How many bytes a UTF-8 byte order mark takes. */
export const UTF8_BOM_BYTES = 3;

/** The first bytes of a UTF-16 (or UTF-32) file with a byte order mark. */
export const UTF16_BOMS: readonly (readonly number[])[] = [
  [0xff, 0xfe],
  [0xfe, 0xff],
];

/** The first bytes of a UTF-8 file with a byte order mark. */
export const UTF8_BOM: readonly number[] = [0xef, 0xbb, 0xbf];

/** A CRLF or a lone CR, the line endings prose has made a line feed. */
export const CARRIAGE_RETURN_PATTERN = /\r\n?/gu;
