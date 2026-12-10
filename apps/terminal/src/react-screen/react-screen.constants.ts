import type { StatusViews } from '../tui/tui.types.js';

/**
 * What an approval whose preview does not fit says, longest first: the first that fits the width is
 * drawn, so the words are whole, never cut mid-word. The last ones, for the narrowest screens,
 * end with `…` and keep what Esc does.
 */
export const APPROVAL_UNFIT_HINTS = [
  'Preview does not fit. Enlarge terminal or Esc to skip.',
  'Preview does not fit. Esc to skip.',
  'Does not fit. Esc to skip.',
  'No fit. Esc skips.',
  'No fit. Esc…',
  'Esc skips…',
  'Esc…',
  '…',
] as const;

/** The control sequence introducer; a resize moves the cursor and erases rows with it. */
export const CSI = '\u001b[';

/** Forces the resize rescue off (`0`) or on (`1`), whatever the terminal is detected to be. */
export const RESIZE_RESCUE_VARIABLE = 'SHEAVLY_RESIZE_RESCUE';

/**
 * Environment variables that, when set and not empty, say the terminal reflows its rows when it
 * is resized (a row wider than the new width becomes more rows). Only there is the rescue safe: a
 * terminal that clips instead would lose history rows to it. Each is set by that terminal alone.
 */
export const RESIZE_REFLOW_VARIABLES = [
  // tmux reflows the lines it wraps when a pane or client is resized.
  'TMUX',
  // kitty reflows wrapped lines on resize.
  'KITTY_WINDOW_ID',
  // VTE (GNOME Terminal, Tilix, Terminator, …) reflows wrapped lines on resize.
  'VTE_VERSION',
  // Alacritty reflows wrapped lines on resize.
  'ALACRITTY_WINDOW_ID',
  // WezTerm reflows wrapped lines on resize.
  'WEZTERM_PANE',
] as const;

/** The `TERM_PROGRAM` values of terminals that reflow on resize; the variable says nothing else. */
export const RESIZE_REFLOW_TERM_PROGRAMS = [
  // iTerm2 reflows wrapped lines on resize.
  'iTerm.app',
] as const;

/** Erases the cursor's row and moves up one: one step of erasing a block of rows upward. */
export const ERASE_ROW_AND_UP = '\u001b[2K\u001b[1A';

/**
 * Most rows the scrollback is given by views in one tick of the views footer's timer, blank rows
 * included: what is over it is told as a count, so a backend that puts and removes views in a loop
 * cannot flood the scrollback.
 */
export const COMMIT_ROWS_PER_TICK = 400;

/** Most views waiting to be written to the scrollback: one over it is counted and dropped, so a flood holds no more memory. */
export const COMMIT_QUEUE_MAX_VIEWS = 256;

/** What the status views add to the status line when there are none, or the feed was lost. */
export const NO_STATUS_VIEWS: StatusViews = { flash: [], status: [] };

/** The working indicator's spinner, one frame after another; reduced motion shows `●` instead. */
export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
