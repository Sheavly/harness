import type { SafeText } from '../render/terminal-text.types.js';
import { STATUS_VIEWS_MAX } from '../views/status-views.constants.js';
import { STATUS_PRIORITY } from './status.constants.js';
import type { ViewStatusSegment } from './tui.types.js';

/** The segment of the flash of a notification, in the same tone and with the same mark as a status view's; none without a text. */
export function flashSegments(text: SafeText | undefined): ViewStatusSegment[] {
  if (text === undefined) return [];

  return [{ priority: STATUS_PRIORITY.flash, parts: [{ text, tone: 'secondary' }] }];
}

/**
 * The status line's segments for the texts of the status views, in the order given, at most
 * `STATUS_VIEWS_MAX`. Every one is in the secondary tone and nothing else, so a view never takes
 * the colour of the state, a warning or `allow all`. The texts come from `statusViewText`, which
 * starts each with `⬡ <owner>`: a view is told from the harness by that mark when there is no colour.
 */
export function statusViewSegments(texts: readonly SafeText[]): ViewStatusSegment[] {
  return texts.slice(0, STATUS_VIEWS_MAX).map((text) => ({
    priority: STATUS_PRIORITY.view,
    parts: [{ text, tone: 'secondary' }],
  }));
}
