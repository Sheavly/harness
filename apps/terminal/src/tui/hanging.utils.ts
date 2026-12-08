import { visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';

/**
 * `text` wrapped to `columns` with a hanging indent: the first row starts with `first`, every
 * following row with `hang` spaces, so a wrapped line stays under what it continues and not flush
 * left. Width is measured as the terminal draws it (wide characters, styling that takes no
 * column), and styling carries across the rows. `hang` is at least the width of `first`; a row
 * is never wider than `columns` unless one character alone is.
 */
export function hangingRows(params: {
  first: string;
  text: string;
  hang: number;
  columns: number;
}): string[] {
  const { first, text, columns } = params;
  const hang = Math.max(params.hang, visibleWidth(first));
  const room = Math.max(columns - hang, 1);

  return wrapTextWithAnsi(text, room).map((row, index) =>
    index === 0 ? `${first}${row}` : `${' '.repeat(hang)}${row}`,
  );
}
