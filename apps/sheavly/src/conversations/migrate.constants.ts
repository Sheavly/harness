/** Exit code of a run ended by the first Ctrl+C (128 + SIGINT), as a shell reports it. */
export const INTERRUPTED_EXIT = 130;

/** How many cells the bar of a conversation is drawn in, at the most. */
export const BAR_WIDTH = 20;

/** The narrowest the bar is drawn before the channel count is dropped instead. */
export const BAR_MIN_WIDTH = 8;

/** The width of a terminal that does not say how wide it is. */
export const DEFAULT_COLUMNS = 80;

export const BAR_FILLED = '█';
export const BAR_EMPTY = '░';

/** The frames of the spinner shown while the server plans, one per redraw. */
export const SPINNER_FRAMES: readonly string[] = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

/** How often a terminal's line is redrawn: about four times a second, so the spinner turns. */
export const REDRAW_MS = 250;

/** Nothing is shown for a conversation until its migration has run this long. */
export const SHOW_AFTER_MS = 1500;

/** Back to the start of the line and erase it: how a redrawn line is replaced or cleared. */
export const REWRITE_LINE = '\r\u001b[K';

/** Without a terminal a progress line is written at each step of this many percent… */
export const PLAIN_STEP_PERCENT = 10;

/** …and, while there is no total to take a percent of, at most this often. */
export const PLAIN_QUIET_MS = 30_000;

/** The widest a reason code is drawn in the summary: the server's code is data too. */
export const REASON_MAX = 40;

export const MS_PER_SECOND = 1000;
export const SECONDS_PER_MINUTE = 60;
