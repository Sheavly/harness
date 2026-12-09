/**
 * How long a view may go without a change before it is written to the scrollback (spec §11.4:
 * "no revision for N seconds, default 10"), on the terminal's own clock from when it saw the change.
 */
export const VIEW_IDLE_MS = 10_000;

/** The rows the footer gives live views whatever the screen's height. */
export const FOOTER_MIN_VIEW_ROWS = 3;

/** The footer gives live views at most the screen's rows divided by this, and at least `FOOTER_MIN_VIEW_ROWS`. */
export const FOOTER_VIEW_ROWS_DIVISOR = 3;
