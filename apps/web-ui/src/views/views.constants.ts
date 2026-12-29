import { VIEW_KEYS } from '@sheavly/ui-runtime/presenters/presenters.constants';
import type { OptionalSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';

/**
 * The optional surfaces the page announces to the runtime: the status bar, the panels and the
 * notifications the conversation shell draws. A page that drew only the transcript would announce
 * none, and the runtime would place such views on the transcript instead.
 */
export const WEB_ANNOUNCED_SURFACES: readonly OptionalSurface[] = [
  'status',
  'panel',
  'notification',
];

/** The catalogue version this page is written with, and what it follows of a node. */
export const WEB_CATALOGUE_VERSION = { major: 1, minor: 0 } as const;

export const WEB_SOURCES = ['node-output', 'node-entries', 'frames'] as const;

/** The input the page takes for a live view it draws: all four kinds a `media` component may forward. */
export const WEB_INPUT = ['pointer', 'wheel', 'key', 'text'] as const;

/** A container narrower than this many pixels is `narrow` (spec section 8.5). */
export const NARROW_BELOW_PX = 480;

/** A container this many pixels wide or wider is `wide`; between the two it is `medium`. */
export const WIDE_FROM_PX = 1024;

/** What the page says when the views can no longer be followed: fixed, never the reason. */
export const VIEWS_LOST_TEXT = 'The views are no longer being updated.';

/** The words of the conversation's layout: names of its regions and of its few controls. */
export const LAYOUT_TEXT = {
  transcript: 'Conversation',
  status: 'Status',
  panels: 'Panels',
  approvals: 'Waiting for your answer',
  notices: 'Notices',
  earlier: 'earlier items are not shown',
  jump: 'Jump to latest',
  dismiss: 'Dismiss',
  details: 'Details',
} as const;

/** What the key of what the user sent starts with, which the transcript sets apart from the replies. */
export const PROMPT_KEY_PREFIX = 'prompt.';

/** What the key of an approval's view starts with: the layout docks those views above the prompt box. */
export const APPROVAL_KEY_PREFIX = `${VIEW_KEYS.approval}.`;
