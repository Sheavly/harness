/**
 * How long a view may go without a change before it is written to the scrollback (spec §11.4:
 * "no revision for N seconds, default 10"), on the terminal's own clock from when it saw the change.
 */
export const VIEW_IDLE_MS = 10_000;

/** Most rows of one view written to the scrollback; the rest is told as a count, so one view cannot flood it. */
export const COMMIT_MAX_ROWS = 200;

/**
 * Most rows of lines a bound log is given when its view is written to the scrollback: the block is
 * clipped at `COMMIT_MAX_ROWS` keeping its first rows, so the newest lines of a log that fills it
 * need the title and the rows above it to fit in what is left.
 */
export const COMMIT_LOG_ROWS = COMMIT_MAX_ROWS - 10;

/** The rows a bound log's view takes in the footer before its lines: the owner's frame label, the log's title and its note of earlier lines. */
export const FOOTER_LOG_HEADER_ROWS = 3;

/** How often the footer draws live views again, at most: the updates in between are drawn together. */
export const VIEWS_REDRAW_MS = 100;

/** The rows the footer gives live views whatever the screen's height. */
export const FOOTER_MIN_VIEW_ROWS = 3;

/** The footer gives live views at most the screen's rows divided by this, and at least `FOOTER_MIN_VIEW_ROWS`. */
export const FOOTER_VIEW_ROWS_DIVISOR = 3;
