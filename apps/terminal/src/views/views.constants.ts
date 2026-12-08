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

/** The cells the frame's gutter takes from every body row: Ink's left border and its padding. */
export const FRAME_GUTTER_CELLS = 1 + GUTTER_PADDING;

/** Most characters of one string a view draws; more is cut with `…` before any work on it (the protocol's inline text limit). */
export const MAX_DRAWN_CHARS = 4000;

/** Most runs of inline text drawn. */
export const MAX_DRAWN_RUNS = 64;

/** Most rows of code drawn; the rest is told as a count. */
export const CODE_ROWS = 40;

/** Most characters of code read; the protocol's limit for text kept inline. */
export const MAX_CODE_CHARS = 48_000;

/** How many rows of the screen a wrapped line of code may take, at most. */
export const CODE_WRAP_ROWS = 3;

/** What stands between a code row's line number and its code. */
export const CODE_NUMBER_RULE = '│';

/** What marks a highlighted line of code, in the column before its number. */
export const CODE_HIGHLIGHT_MARK = '▌';

/** The rule of a divider. */
export const DIVIDER_MARK = '─';

/** The bar of a progress: a filled cell, an empty one and a cell of an unknown amount. */
export const BAR_FULL = '█';
export const BAR_EMPTY = '░';
export const BAR_UNKNOWN = '▒';

/** The bar's width in cells, within what a row has room for. */
export const BAR_MIN_CELLS = 4;
export const BAR_MAX_CELLS = 20;

/** The tone a progress is drawn in by its state, so its state shows as a mark and a colour besides its word. */
export const PROGRESS_STATE_TONES = {
  running: 'neutral',
  paused: 'warning',
  done: 'success',
  failed: 'danger',
} as const;

/** The blank rows between the children of a stack, by its `gap` (a stack with none says `normal`). */
export const STACK_GAP_ROWS = { none: 0, small: 0, normal: 1 } as const;

/**
 * The cells a section's children are set in from their parent. A list item is set in by the width
 * of its own marker (`•` and a space, or its number, a dot and a space) instead. Either way
 * `NestedLevel` takes the cells from the columns its children measure as it draws them, so the
 * indent and the width left for what is inside it are one number.
 */
export const INDENT_CELLS = 2;

/**
 * How many levels of sections and lists indent; one nested deeper is drawn flat, where its parent
 * ends, so a tree of any depth leaves the width for its text (a list past it loses its markers).
 */
export const MAX_INDENT_LEVELS = 4;

/** The heading mark of a section, repeated by its level, and the mark of one a reader could fold. */
export const SECTION_LEVEL_MARK = '#';
export const COLLAPSIBLE_MARK = '▾';

/** The marker of an item of an unordered list. */
export const LIST_BULLET = '•';

/** The widest a `kv` label column is, by width class (it is as wide as its widest label, up to this). */
export const KV_LABEL_MAX_CELLS = { medium: 20, wide: 32 } as const;

/** The cells between a `kv` label column and its values, by width class. */
export const KV_GAP_CELLS = { medium: 2, wide: 3 } as const;

/** What ends the label of a `kv` item that is stacked above its value. */
export const KV_STACKED_LABEL_END = ':';

/** What stands for the items of a list or `kv` that are not drawn. */
export const MORE_ITEMS_MARK = 'more items';

/** What stands for an image that is not drawn. */
export const IMAGE_MARK = '▨';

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
