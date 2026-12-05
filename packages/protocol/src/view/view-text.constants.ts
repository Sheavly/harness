/** What `viewText` indents a block by, per level of nesting. */
export const TEXT_INDENT = '  ';

/** The line breaks of author text (CRLF, CR, LF): each becomes a space in a one-line field. */
export const NEWLINE_PATTERN = /\r\n|\r|\n/g;

/** The heading level of a section that has none. */
export const DEFAULT_SECTION_LEVEL = 2;

/** The cells of a progress bar: filled `#`, empty `-`, unknown `?`. */
export const PROGRESS_BAR_WIDTH = 8;

/** The widest a text table is, in code points, borders included. */
export const MAX_TABLE_TEXT_WIDTH = 80;

/** The most rows a text table shows; the rest are counted in a `N more rows` line. */
export const MAX_TABLE_TEXT_ROWS = 20;

/** Between two columns of a text table. */
export const TABLE_COLUMN_SEPARATOR = ' | ';

/** Under the header of a text table, between two columns. */
export const TABLE_RULE_SEPARATOR = '-+-';

/** The mark of a cut cell. */
export const TABLE_CUT_MARK = '…';

/** The label a `confirm` shows for cancelling when it names none. */
export const DEFAULT_CANCEL_LABEL = 'Cancel';

/** The line of a table without rows and without an `empty` text. */
export const NO_ROWS_TEXT = '(no rows)';

/** The word that opens a confirm's title line. */
export const CONFIRM_PREFIX = 'Confirm: ';

/** The type a marker names when the component's own `type` is not a plain word. */
export const UNKNOWN_TYPE_NAME = 'component';

/** A marker names a type only when it is a short lowercase word. */
export const MARKER_TYPE_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** The deepest a fallback chain is followed. */
export const MAX_FALLBACK_DEPTH = 16;
