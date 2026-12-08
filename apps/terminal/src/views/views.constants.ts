import type { ViewTone } from '@sheavly/protocol/view/view.types';

/** Under this many columns a surface is `narrow` (spec §8.1); from it up to `WIDE_FROM_COLUMNS` it is `medium`. */
export const NARROW_BELOW_COLUMNS = 60;

/** From this many columns a surface is `wide`. */
export const WIDE_FROM_COLUMNS = 120;

/** The blank cells between the frame's gutter (Ink's left border) and the body. */
export const GUTTER_PADDING = 1;

/** How many rows of the terminal a view's title may take after the owner, at most. */
export const TITLE_ROWS = 2;

/** The least the title gets, however long the owner is. */
export const MIN_TITLE_CELLS = 8;

/** What stands for the part of a line that was cut. */
export const CUT_MARK = '…';

/** What a lone surrogate (half of a character) is drawn as. */
export const LONE_SURROGATE_MARK = '\uFFFD';

/** How many columns a tab takes where a row must be one line of single cells. */
export const TAB_SPACES = 4;

/**
 * The text each tone carries, so no tone is told from another by its colour alone (`NO_COLOR`, the
 * colourblind theme, a monochrome terminal). `info` has no colour of its own in the theme, so its
 * mark is all that sets it apart; `neutral` carries none.
 */
export const TONE_MARKS: Record<ViewTone, string> = {
  neutral: '',
  muted: '·',
  accent: '▸',
  info: 'ℹ',
  success: '✓',
  warning: '⚠',
  danger: '✗',
};
