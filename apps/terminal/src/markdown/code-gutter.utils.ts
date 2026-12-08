import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { FENCE_CUT_MARK } from './markdown.constants.js';

/**
 * A gutter and a line of code as one row of at most `width` columns. A line wider than what the
 * gutter leaves is cut with `…` (never wrapped under the gutter), by display width: an escape
 * code, a surrogate pair and a wide character are never split, and the cut ends any style it
 * left open (the cut text is closed with a reset before the `…`). A width too narrow for the
 * gutter cuts the gutter itself.
 */
export function fenceRow(params: { gutter: string; code: string; width: number }): string {
  const { gutter, code, width } = params;
  const room = Math.max(1, width - visibleWidth(gutter));
  const body = visibleWidth(code) > room ? truncateToWidth(code, room, FENCE_CUT_MARK) : code;
  const row = `${gutter}${body}`;

  return (visibleWidth(row) > width ? truncateToWidth(row, width, '') : row).trimEnd();
}
