import type { ViewTone } from '@sheavly/protocol/view/view.types';
import type { LiveSnapshot } from '@sheavly/ui-runtime/live/live.types';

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

/** A space separator (`\p{Zs}`): drawn as one ASCII space where a view shows lookalike characters. */
export const SPACE_SEPARATOR = /\p{Zs}/u;

/** How many columns a tab takes where a row must be one line of single cells. */
export const TAB_SPACES = 4;

/**
 * What stands before every row of a view's body in plain text (the line chat and replay), the
 * first too: the header is the only row at column 0, so a row of the view's own text never stands
 * where the screen's or a replay's own lines (a header, a step's label, a note, a prompt) start and
 * cannot pass for one. It comes before the indent the text form gives a row itself (a line after
 * the first of a text, a nested list), so a body row is at two columns or more.
 */
export const VIEW_BODY_INDENT = '  ';

/** The cells the frame's gutter takes from every body row: Ink's left border and its padding. */
export const FRAME_GUTTER_CELLS = 1 + GUTTER_PADDING;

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

/** Most rows of a table drawn as a grid, and most drawn as records (each takes a row per column); the rest is told as a count. */
export const TABLE_ROWS = 20;
export const TABLE_RECORDS = 10;

/** The blank cells between the columns of a table grid. */
export const TABLE_GAP_CELLS = 2;

/**
 * The cells a table column keeps before the grid gives up on it: a column hides, lowest priority
 * first, when it would have to be narrower (a column whose text is shorter keeps that width).
 */
export const TABLE_MIN_COLUMN_CELLS = 8;

/** The cells a column holding a component is given when the grid measures it: the runtime hands it drawn, so its text is not known. */
export const TABLE_COMPONENT_CELLS = 24;

/** The cells a tone's mark and the space after it take in front of a text. */
export const TONE_MARK_CELLS = 2;

/** What stands for a cell with nothing in it. */
export const TABLE_EMPTY_CELL = '—';

/** How a cell is set in its column box, by the column's `align`. */
export const TABLE_JUSTIFY = { start: 'flex-start', end: 'flex-end', center: 'center' } as const;

/** What marks the column a table is sorted by, by direction, in the text of its header. */
export const SORT_MARKS = { asc: '▲', desc: '▼' } as const;

/** The priority a grid never gives up a column of, however narrow the row. */
export const TABLE_KEPT_PRIORITY = 1;

/** The priority of a column that names none: the runtime keeps it on a narrow surface, so it is kept here too. */
export const TABLE_DEFAULT_PRIORITY = 1;

/** Most lines of a log drawn, the last ones; the earlier ones are told as a count. */
export const LOG_TAIL_ROWS = 20;

/**
 * What a log bound to a source says where it stands, in words: a source nobody follows is drawn
 * as the name of its node, one that cannot be followed adds why (`LIVE_UNAVAILABLE_REASONS`, by
 * what it binds), one that is followed and has given nothing yet says it waits (or, once finished,
 * that it gave none). A failed one says so under what it gave, in the words the text UI uses.
 */
export const LIVE_UNAVAILABLE_REASONS = {
  'node-output': 'not available: too many live logs',
  'node-entries': 'not available: too many live logs, or entries it does not own',
} as const;
export const LIVE_WAITING_NOTE = '(waiting for output)';
export const LIVE_EMPTY_NOTE = '(no output)';

/** What a replay says under a view that binds a log to a node, one row for each such log: it reads a file, so nothing is followed. */
export const REPLAY_NOT_FOLLOWED_NOTE = '(not followed: replay has no live source)';

/** What a bound log is drawn from when nothing gives it lines: its source as the name of its node. */
export const LOG_NOT_FOLLOWED: LiveSnapshot = { status: 'idle', lines: [], version: 0 };

/** What leads the note of the log lines that are not drawn. */
export const EARLIER_LINES_MARK = '▸';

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

/** The brackets of a drawn button: they say it is an action, in a terminal that cannot press it yet. */
export const BUTTON_OPEN = '[ ';
export const BUTTON_CLOSE = ' ]';

/** The cells cut from a button's label for its brackets and mark, and the cells between two buttons of a row. */
export const BUTTON_FRAME_CELLS = 6;
export const BUTTON_GAP_CELLS = 2;

/** The mark in front of a button's label, by its style, so the style reads without colour (the tones' own marks, which a style shares a meaning with). */
export const BUTTON_STYLE_MARKS = {
  default: TONE_MARKS.neutral,
  primary: TONE_MARKS.accent,
  subtle: TONE_MARKS.muted,
  danger: TONE_MARKS.danger,
} as const;

/** Most options of a select or choice drawn under a field; the rest is told as a count. */
export const OPTION_ROWS = 12;

/** The box of an option a user picks one of, and of one a user may pick several of, unselected and selected. */
export const OPTION_BOXES = {
  single: { off: '( )', on: '(•)' },
  multiple: { off: '[ ]', on: '[x]' },
} as const;

/** The box of a toggle, off and on, and the words after it. */
export const TOGGLE_BOXES = { off: '[ ] off', on: '[x] on' } as const;

/** What a field's value box holds when the field has no default: a placeholder is marked as one. */
export const FIELD_EMPTY_VALUE = '(empty)';
export const FIELD_PLACEHOLDER_OPEN = '(placeholder: ';

/** What separates the hints of a field, and the cells a field's rows are set in. */
export const FIELD_HINT_SEPARATOR = ' · ';
export const FIELD_INDENT_CELLS = 2;

/** What a view whose component threw is drawn as, inside its frame: nothing the view held. */
export const VIEW_FAILED_TEXT = '⚠ this view failed to draw';

/** What stands for an image that is not drawn. */
export const IMAGE_MARK = '▨';
