import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { hangingRows } from './hanging.utils.js';
import { HARNESS_HANG_COLUMNS, HARNESS_INDENT_COLUMNS } from './tui.constants.js';

/** One line of the harness's, moved in; wrapped under its own start when it is wider than `columns`. */
function harnessRow(params: { line: string; columns: number }): string {
  const { line, columns } = params;

  // Nothing to show: a blank line, or only the style codes a look closes a painted line with.
  if (visibleWidth(line) === 0) return line;

  const indent = ' '.repeat(HARNESS_INDENT_COLUMNS);

  if (visibleWidth(`${indent}${line}`) <= columns) return `${indent}${line}`;

  // A line that starts with spaces of its own (a detail) wraps under its text, not under the mark.
  const lead = /^ */.exec(line)?.[0].length ?? 0;

  const rows = hangingRows({
    first: `${indent}${' '.repeat(lead)}`,
    text: line.slice(lead),
    // Leaves a column for text, so a narrow screen wraps instead of overflowing by the hang.
    hang: Math.min(HARNESS_INDENT_COLUMNS + lead + HARNESS_HANG_COLUMNS, Math.max(columns - 1, 1)),
    columns,
  });

  // A screen too narrow for the indent and the text cuts the row with `…`, never draws it wider.
  return rows.map((row) => cutToColumns({ row, columns })).join('\n');
}

/** `row`, cut with `…` when wider than `columns` (one column at least is kept). */
function cutToColumns(params: { row: string; columns: number }): string {
  const { row, columns } = params;

  return visibleWidth(row) > columns ? truncateToWidth(row, Math.max(columns, 1), '…') : row;
}

/**
 * What the harness says, set apart from the conversation: every line that shows something moved in
 * by `HARNESS_INDENT_COLUMNS`, and a line the look did not cut to the width (a notice, a step's
 * title) wrapped with a hanging indent, so a wrapped row never falls back to column 0, where the
 * conversation is. Blank lines stay empty.
 */
export function harnessRows(params: { text: string; columns: number }): string {
  const { text, columns } = params;

  return text
    .split('\n')
    .map((line) => harnessRow({ line, columns }))
    .join('\n');
}
