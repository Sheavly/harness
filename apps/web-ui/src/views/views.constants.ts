import type { OptionalSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';

/**
 * The optional surfaces the page announces to the runtime: none yet, so a view meant for the
 * status line, a panel or a notification is placed on the transcript instead and nothing a
 * writer shows is lost. The status bar, panels and notifications are the conversation shell's.
 */
export const WEB_ANNOUNCED_SURFACES: readonly OptionalSurface[] = [];

/** A container narrower than this many pixels is `narrow` (spec section 8.5). */
export const NARROW_BELOW_PX = 480;

/** A container this many pixels wide or wider is `wide`; between the two it is `medium`. */
export const WIDE_FROM_PX = 1024;

/** What the page says when the views can no longer be followed: fixed, never the reason. */
export const VIEWS_LOST_TEXT = 'The views are no longer being updated.';
