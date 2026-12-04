// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import {
  ALPHABET_SIZE,
  COLUMN_MAX_LETTERS,
  FORGED_LINE_PATTERN,
  FORGED_LINE_PREFIX,
  GRID_MAX_COLUMNS,
} from './spreadsheet.constants.ts';

/**
 * The column of a cell reference (`B3` is 2, `AA1` is 27), or `undefined` for a reference that
 * names no cell of the grid (no letters, more than three, past `XFD`). Only the letters are read.
 */
export function columnOf(reference: string): number | undefined {
  let column = 0;
  let letters = 0;

  for (const character of reference.toUpperCase()) {
    if (character < 'A' || character > 'Z') break;

    letters += 1;

    if (letters > COLUMN_MAX_LETTERS) return undefined;

    column = column * ALPHABET_SIZE + (character.charCodeAt(0) - 'A'.charCodeAt(0) + 1);
  }

  return column >= 1 && column <= GRID_MAX_COLUMNS ? column : undefined;
}

/**
 * One row as a line of tab-separated fields, the empty cells between kept as empty fields and the
 * trailing ones left off. A line that starts the way a line of ours does (`---`) is indented, so a
 * cell's text can never pass for a sheet marker or a note.
 */
export function rowLine(row: ReadonlyMap<number, string>): string {
  let line = '';
  let previous = 0;

  for (const column of [...row.keys()].toSorted((a, b) => a - b)) {
    const tabs = previous === 0 ? column - 1 : column - previous;

    line += `${'\t'.repeat(tabs)}${row.get(column) ?? ''}`;
    previous = column;
  }

  return FORGED_LINE_PATTERN.test(line) ? `${FORGED_LINE_PREFIX}${line}` : line;
}
