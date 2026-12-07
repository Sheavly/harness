import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { hangingRows } from '../tui/hanging.utils.js';
import { RESULT_HANG } from './render.constants.js';

/**
 * A step's result line wrapped to `columns`: the first row starts with `lead` (the `⎿` and its
 * mark), every following row hangs under the text, so the seconds never land alone at column 0.
 * Ends with a newline, as every look line does. No row is wider than `columns`: on a screen so
 * narrow that the text has less room than one wide character (7 columns or fewer), a row that
 * cannot be wrapped is cut with `…`.
 */
export function resultRow(params: { lead: string; text: string; columns: number }): string {
  const { lead, text, columns } = params;
  const rows = hangingRows({ first: lead, text, hang: RESULT_HANG, columns }).map((row) =>
    visibleWidth(row) > columns ? truncateToWidth(row, columns, '…') : row,
  );

  return `${rows.join('\n')}\n`;
}
