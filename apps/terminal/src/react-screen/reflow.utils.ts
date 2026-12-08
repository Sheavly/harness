import { visibleWidth } from '@earendil-works/pi-tui';
import {
  CSI,
  ERASE_ROW_AND_UP,
  RESIZE_REFLOW_TERM_PROGRAMS,
  RESIZE_REFLOW_VARIABLES,
  RESIZE_RESCUE_VARIABLE,
} from './react-screen.constants.js';

/**
 * Whether the resize rescue runs: `SHEAVLY_RESIZE_RESCUE=1` or `0` decides; otherwise only a
 * terminal known to reflow (`RESIZE_REFLOW_VARIABLES`, `TERM_PROGRAM`) turns it on. Elsewhere Ink
 * handles a resize alone, as it always did.
 */
export function resizeRescueEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  const forced = env[RESIZE_RESCUE_VARIABLE];

  if (forced === '1') return true;
  if (forced === '0') return false;

  const program = env.TERM_PROGRAM;

  if (RESIZE_REFLOW_VARIABLES.some((name) => (env[name] ?? '') !== '')) return true;

  return RESIZE_REFLOW_TERM_PROGRAMS.some((known) => known === program);
}

/** How many more rows a terminal reflowing `row` to `columns` gives it than the one it had. */
function extraRows(params: { row: string; columns: number }): number {
  const { row, columns } = params;

  return Math.max(1, Math.ceil(visibleWidth(row) / columns)) - 1;
}

/**
 * What to write when the terminal narrows to `columns`, before Ink erases the footer it drew at
 * the old width. Ink erases as many rows as it drew, but a terminal that reflows wraps each row
 * wider than `columns` into more, so the rows above what Ink erases stay behind as copies.
 *
 * `rows` are the footer's rows as drawn. With the caret in the input (`cursor`, its column and its
 * row from the footer's top) Ink erases from the caret up by the rows it counted: this moves the
 * caret up by the rows the reflow added above it, so it ends on the footer's first row. Without
 * a caret Ink erases upward from the blank row under the footer: this erases the whole reflowed
 * footer itself, then moves down so Ink's own erase lands on rows that are already blank. Empty
 * when nothing wraps, and when `columns` is not a positive integer. It never moves up over more
 * rows than the footer occupies at `columns`, so no row above the footer is touched; on a terminal
 * that clips instead of reflowing the rows it erases are still the footer's, plus the rows
 * `added` that a reflow would have made, which is why it runs only where the terminal reflows
 * (`resizeRescueEnabled`).
 */
export function reflowRescue(params: {
  rows: readonly string[];
  columns: number;
  cursor: { x: number; y: number } | undefined;
}): string {
  const { rows, columns, cursor } = params;

  if (!Number.isSafeInteger(columns) || columns < 1) return '';

  const extra = rows.map((row) => extraRows({ row, columns }));
  const added = extra.reduce((sum, count) => sum + count, 0);
  // The footer's own rows at the new width: the most that may be moved over.
  const height = rows.length + added;

  if (cursor) {
    const above = extra.slice(0, cursor.y).reduce((sum, count) => sum + count, 0);
    const up = Math.min(above + Math.floor(cursor.x / columns), height);

    return up > 0 ? `${CSI}${String(up)}A` : '';
  }

  if (added === 0) return '';

  // Up over the footer's rows from the blank row Ink leaves its caret on, erasing each.
  return `${ERASE_ROW_AND_UP.repeat(height)}${CSI}2K${CSI}G${CSI}${String(rows.length)}B`;
}
