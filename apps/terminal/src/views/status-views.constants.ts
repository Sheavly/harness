import type { OptionalSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';

/**
 * The optional surfaces the chat announces, exactly the ones it draws: a view for any other is
 * placed on the transcript by the runtime, so none is ever lost.
 */
export const ANNOUNCED_SURFACES: readonly OptionalSurface[] = ['status', 'notification', 'panel'];

/**
 * The most cells the flash of a notification takes, `⬡ owner: title — text +N`, by the screen's
 * width class: more than a status view, as it is what just happened and it comes before the
 * harness's lower segments.
 */
export const FLASH_CELLS = { narrow: 30, medium: 50, wide: 70 } as const;

/** What stands between a notification's title and its text. */
export const FLASH_TITLE_END = ' — ';

/** What leads the count of the notifications a flash does not show. */
export const FLASH_MORE_MARK = ' +';

/**
 * The most cells a status view's segment takes, `⬡ owner: text`, by the screen's width class: the
 * harness's own segments come first and a view gets what a width can spare.
 */
export const STATUS_VIEW_CELLS = { narrow: 24, medium: 40, wide: 60 } as const;

/**
 * The fewest cells of a view's text, the `…` counted, a status-line segment cut to the room left
 * may keep: with less the segment is not shown, its owner and the mark alone say nothing.
 */
export const MIN_VIEW_TEXT_CELLS = 4;

/** The most status views drawn in the status line; the rest are not drawn (they stay in the runtime). */
export const STATUS_VIEWS_MAX = 4;

/** What no cap can be: the owner of a view's segment is cut by nothing. */
export const UNCUT = 9_007_199_254_740_991;

/** What stands between the owner and the text of a view's segment. */
export const STATUS_VIEW_OWNER_END = ': ';

/** The status line's own separator is the middle dot; in a view's text it is this look-alike, so a view cannot draw a segment boundary. */
export const SEGMENT_DOT = '\u00B7';
export const BODY_DOT = '\u2219';
