/** The type's name: `<extension>.<name>`, as the manifest declares it. */
export const SPREADSHEET_TYPE_NAME = 'spreadsheet.workbook';

/**
 * The one media type the type takes: an Excel workbook (.xlsx). `.xlsm` (macros are never run or
 * shown, and nothing here needs them), `.ods` and the legacy binary `.xls` are not taken.
 */
export const SPREADSHEET_MEDIA_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;

/** The ZIP records `inspect` and the worker read, by their signatures (little endian). */
export const ZIP_LOCAL_HEADER_SIGNATURE = 0x04_03_4b_50;
export const ZIP_CENTRAL_ENTRY_SIGNATURE = 0x02_01_4b_50;
export const ZIP_END_SIGNATURE = 0x06_05_4b_50;

/** The sizes of those records' fixed parts, in bytes. */
export const ZIP_END_RECORD_BYTES = 22;
export const ZIP_CENTRAL_ENTRY_BYTES = 46;
export const ZIP_LOCAL_HEADER_BYTES = 30;

/** The end record is looked for in the last bytes: its fixed part and a comment of at most 65,535. */
export const ZIP_END_SEARCH_BYTES = 65_557;

/** A 16-bit count or a 32-bit size or offset at its maximum says the real value is in a zip64 record. */
export const ZIP_MAX_UINT16 = 0xff_ff;
export const ZIP_MAX_UINT32 = 0xff_ff_ff_ff;

/** The general purpose flag bits that mean encryption (bit 0) and strong encryption (bit 6). */
export const ZIP_ENCRYPTED_FLAGS = 0x41;

/** The compression methods read: stored and deflate. */
export const ZIP_METHOD_STORED = 0;
export const ZIP_METHOD_DEFLATE = 8;

/**
 * What a zip may declare before it is refused, all checked from the directory without inflating: at
 * most this many entries (a workbook has a few dozen), this long a name, this many bytes inflated
 * by one entry and by all of them together, and a ratio of declared to stored size no entry above
 * `ZIP_RATIO_FREE_BYTES` may pass.
 */
export const ZIP_MAX_ENTRIES = 1000;
export const ZIP_MAX_NAME_BYTES = 512;
export const ZIP_MAX_ENTRY_BYTES = 67_108_864;
export const ZIP_MAX_TOTAL_BYTES = 268_435_456;
export const ZIP_MAX_RATIO = 200;
export const ZIP_RATIO_FREE_BYTES = 1_048_576;

/** The parts a workbook has, by their name in the zip. */
export const CONTENT_TYPES_PART = '[Content_Types].xml';
export const WORKBOOK_PART = 'xl/workbook.xml';
export const WORKBOOK_RELS_PART = 'xl/_rels/workbook.xml.rels';
export const STYLES_PART = 'xl/styles.xml';
export const SHARED_STRINGS_PART = 'xl/sharedStrings.xml';
export const WORKBOOK_FOLDER = 'xl/';
export const WORKSHEETS_FOLDER = 'xl/worksheets/';

/** `inspect` reads `xl/workbook.xml` for the sheet count only when it declares at most this many bytes. */
export const INSPECT_WORKBOOK_MAX_BYTES = 32_768;

/** The relationship type a worksheet has (chart sheets and the rest are not read). */
export const WORKSHEET_RELATIONSHIP_SUFFIX = '/worksheet';

/** A sheet is hidden when its state says so. */
export const HIDDEN_SHEET_STATES = ['hidden', 'veryHidden'] as const;

/**
 * What a text form is held to. Sheets, rows and columns read, characters of one cell; the text in
 * all is at most `SPREADSHEET_TEXT_MAX_CHARS`, one more than the core keeps: it must stay at least
 * the core's `MAX_ATTACHMENT_TEXT_CHARS` (2,000,000), which cuts whatever is longer, and the extra
 * character is what makes the core see a longer text and write its cut note.
 */
export const SPREADSHEET_MAX_SHEETS = 50;
export const SPREADSHEET_MAX_ROWS = 10_000;
export const SPREADSHEET_MAX_COLUMNS = 200;
export const SPREADSHEET_MAX_CELL_CHARS = 2000;
export const SPREADSHEET_TEXT_MAX_CHARS = 2_000_000;

/** The longest a sheet name is shown; a name is untrusted and a sheet marker holds it. */
export const SHEET_NAME_MAX_CHARS = 64;

/** The cells a worksheet can hold on its grid: a reference past either is not one. */
export const GRID_MAX_COLUMNS = 16_384;

/** What may follow `<row` for it to be a row element and not another (`<rowBreaks>`): a space, `>` or `/`. */
export const ROW_TAG_ENDINGS: readonly string[] = [' ', '>', '/', '\n', '\t', '\r'];

/** A column is named by at most this many letters (`XFD`) of an alphabet of this size. */
export const COLUMN_MAX_LETTERS = 3;
export const ALPHABET_SIZE = 26;
export const GRID_MAX_ROWS = 1_048_576;

/**
 * A sheet is read until it has the rows it may show, and no further than these: at most this many
 * cells in all, over every sheet of the workbook (a sheet of millions of empty styled cells shows
 * nothing and costs a lot to read: measured at about 1.6 microseconds a cell on one machine, so
 * a few seconds in all, which the worker's deadline of 8 leaves room for on a slower one), and the
 * rows a grid has (`GRID_MAX_ROWS`) in one sheet. A text of 2,000,000 characters holds far fewer
 * cells than this, so a workbook with anything in its cells reaches the text's cap first. Past
 * the cells the rest of that sheet is not read (it is said to be not shown, with no count), and
 * the sheets after the cells ran out are not read; past the rows, the rest are counted as rows
 * not shown.
 */
export const WORKBOOK_MAX_SCANNED_CELLS = 1_500_000;

/**
 * The work of reading sheets is bounded by what the scanner visits, cells or not (a flood of
 * `<x/>` is no cell and costs as much as one): every piece of markup (opening and closing tags,
 * comments, instructions, CDATA) and every byte, in one sheet and in all the sheets of a workbook.
 * The workbook's budget is shared by every part of it (the workbook, its relationships, the
 * styles, the shared strings and the sheets), so the most a workbook costs is one budget's worth.
 * Measured (`docs/design.md` has the numbers) a visit costs about 0.4 microseconds, so the budget
 * is about two seconds of the worker's deadline of 8. A sheet that reaches a cap stops there and
 * says the rest is not shown, the sheets after the workbook's are not read, and a part that is not
 * a sheet (the styles, the workbook part) is refused, the shared strings kept as far as they were
 * read. A workbook with a few hundred thousand cells of real text reaches the text's cap of
 * 2,000,000 characters first.
 */
export const SHEET_MAX_SCANNED_ITEMS = 3_000_000;
export const WORKBOOK_MAX_SCANNED_ITEMS = 5_000_000;
export const SHEET_MAX_SCANNED_BYTES = 33_554_432;
export const WORKBOOK_MAX_SCANNED_BYTES = 67_108_864;

/**
 * The shared strings kept: at most this many, this many characters in all. A workbook that
 * declares more keeps the first and says the rest are missing; a cell that points at one that was
 * not kept is empty. No count the file states is trusted.
 */
export const SHARED_STRINGS_MAX_COUNT = 1_000_000;
export const SHARED_STRINGS_MAX_CHARS = 16_000_000;

/** The sheets listed in `xl/workbook.xml` that are read at all, however many it names. */
export const WORKBOOK_MAX_SHEET_ELEMENTS = 1000;

/** The relationships read from `xl/_rels/workbook.xml.rels`. */
export const RELATIONSHIPS_MAX = 2000;

/** The cell formats read: a style that points past this is not a date. */
export const STYLES_MAX_FORMATS = 100_000;

/** The total bytes the worker inflates, over every part it reads: the sheets past it are not read. */
export const WORKER_MAX_INFLATED_BYTES = 134_217_728;

/** The XML scanner's bounds: nesting, bytes of one tag, attributes of one tag, bytes of one text. */
export const XML_MAX_DEPTH = 128;
export const XML_MAX_TAG_BYTES = 65_536;
export const XML_MAX_ATTRIBUTES = 64;
export const XML_MAX_TEXT_BYTES = 65_536;

/** The five entities XML predefines; any other named entity is left as the file wrote it. */
export const XML_NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** The bytes the scanner tells markup apart by: `<`, `>`, `"` and `'`. */
export const XML_BYTE_LT = 0x3c;
export const XML_BYTE_GT = 0x3e;
export const XML_BYTE_DOUBLE_QUOTE = 0x22;
export const XML_BYTE_SINGLE_QUOTE = 0x27;

/** What follows `<` in markup that is not an element, and what ends each kind of it. */
export const XML_BYTE_CLOSE_MARK = 0x2f;
export const XML_BYTE_INSTRUCTION_MARK = 0x3f;
export const XML_BYTE_DECLARATION_MARK = 0x21;
export const XML_INSTRUCTION_END = '?>';
export const XML_COMMENT_START = '!--';
export const XML_COMMENT_END = '-->';
export const XML_CDATA_START = '![CDATA[';
export const XML_CDATA_END = ']]>';

/** An entity as the scanner reads it: a name, or a decimal or hexadecimal code point (at most 8 digits). */
export const XML_ENTITY_PATTERN = /&(?:#x([0-9a-f]{1,8})|#([0-9]{1,8})|([a-z]{2,4}));/giu;

/** The highest Unicode code point, and the one that stands for what cannot be decoded. */
export const MAX_CODE_POINT = 0x10_ff_ff;
export const REPLACEMENT_CHARACTER = '\u{fffd}';

/** Excel's own text for a truncated cell. */
export const CELL_ELLIPSIS = '…';

/**
 * Runs of these inside a cell or a sheet's name collapse to one space: a cell is one field of one
 * line. Every control character (C0, DEL and C1, which holds U+0085, a line break to the core), the
 * line and paragraph separators, the bidirectional controls that reorder what is shown, the tag
 * characters and the characters of no width (U+200B, U+2060, U+FEFF, the marks U+200E and U+200F).
 * U+200C and U+200D stay: scripts and emoji sequences are written with them.
 */
export const CELL_WHITESPACE_PATTERN =
  /[\p{Cc}\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]+/gu;

/** The message V8 gives when a string would be longer than it allows: the one RangeError that is a verdict on the file. */
export const STRING_TOO_LONG_MESSAGE = 'Invalid string length';

/** A line of ours starts with this, so a line of a cell's that does is indented. */
export const FORGED_LINE_PATTERN = /^[^\S\n]*---/u;
export const FORGED_LINE_PREFIX = '  ';

/** The type's cell kinds, as the file's `t` attribute says. */
export const CELL_TYPE_SHARED = 's';
export const CELL_TYPE_INLINE = 'inlineStr';
export const CELL_TYPE_BOOLEAN = 'b';

/** The built-in number formats that are dates or times (the specification's ids). */
export const BUILTIN_DATE_FORMAT_IDS: readonly number[] = [
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51,
  52, 53, 54, 55, 56, 57, 58,
];

/**
 * Excel counts days from 1899-12-30 (1904-01-01 in a workbook that says so), apart from its 1900
 * leap-year bug. The epochs are in days since 1970-01-01: dates are worked out with integer
 * arithmetic (`isoDateOfDays`), never with a clock or `Date`, since nothing here knows the time.
 */
export const EXCEL_EPOCH_1900_DAYS = -25_569;
export const EXCEL_EPOCH_1904_DAYS = -24_107;
export const EXCEL_LEAP_BUG_SERIAL = 60;
export const EXCEL_LAST_SERIAL = 2_958_465;
export const SECONDS_PER_DAY = 86_400;

/** What a failed read of a file is called in the facts and the outcomes. */
export const SPREADSHEET_FAILURE_CACHEABLE = {
  unreadable: true,
  timeout: false,
  memory: false,
  failed: false,
} as const;

/** What a text form that fails says. It never holds anything the file or a library said. */
export const SPREADSHEET_UNREADABLE_MESSAGE = 'Could not read this workbook.';

/** What `inspect` throws, to the person who attached the file. */
export const NOT_A_WORKBOOK_MESSAGE =
  'This zip file is not an Excel workbook: it has no xl/workbook.xml (a Word or PowerPoint file, perhaps).';
export const DAMAGED_MESSAGE =
  'This workbook is damaged: its zip directory cannot be read. Attach a complete copy.';
export const REFUSED_XML_MESSAGE =
  'This workbook is refused: its index (xl/workbook.xml) holds XML a workbook never has (a DOCTYPE or entity definitions, or markup past the limits).';

/** What `inspect` says for each way a zip's directory is refused. */
export const ZIP_PROBLEM_MESSAGES = {
  not_zip:
    'This is not an Excel workbook (.xlsx): it is not a zip file. An old .xls file or a password-protected workbook is not taken either.',
  damaged: DAMAGED_MESSAGE,
  encrypted:
    'This workbook is encrypted, so it cannot be read. Remove the protection and attach it again.',
  unsupported:
    'This workbook uses a zip feature that is not supported (zip64, several disks or an unusual compression).',
  unsafe:
    'This workbook is refused: its zip directory declares more than a workbook has (too many parts, too much data once inflated or a size out of proportion).',
  bad_name:
    'This workbook is refused: a part of it has a name that is not a plain path inside the file.',
} as const;

/** The worker file, without its suffix: `.ts` when this code runs from source, `.js` built. */
export const SPREADSHEET_WORKER_FILE = './spreadsheet-read-worker.helper';

/** The memory a worker's heap may use, in MiB; past it the worker is stopped, not the server. */
export const SPREADSHEET_WORKER_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  stackSizeMb: 4,
} as const;

/**
 * The core gives a text form `TEXT_FORM_TIMEOUT_MS` (10,000) and then aborts it, which is not
 * importable here, so these literals are kept in step with it by a test (as the PDF's are): a read
 * is ended after `SPREADSHEET_DEADLINE_MS` or what is left of `SPREADSHEET_CALL_BUDGET_MS` after
 * the wait in the shared pool's queue, whichever is less.
 */
export const SPREADSHEET_DEADLINE_MS = 8000;
export const SPREADSHEET_CALL_BUDGET_MS = 9000;

/** The text results kept so a conversation that holds a workbook does not parse it on every model call. */
export const SPREADSHEET_CACHE_MAX_ENTRIES = 16;
export const SPREADSHEET_CACHE_MAX_CHARS = 8_000_000;

/**
 * How long a read that ran out of its deadline is remembered, in milliseconds: a workbook that is
 * too slow to read costs one worker for the deadline a minute, not one on every model call, and a
 * timeout caused by load is tried again after it. Never kept for an abort.
 */
export const SPREADSHEET_CACHE_TIMEOUT_MS = 60_000;
