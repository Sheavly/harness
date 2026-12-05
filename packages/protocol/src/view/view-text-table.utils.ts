import {
  MAX_TABLE_TEXT_ROWS,
  MAX_TABLE_TEXT_WIDTH,
  NO_ROWS_TEXT,
  TABLE_COLUMN_SEPARATOR,
  TABLE_CUT_MARK,
  TABLE_RULE_SEPARATOR,
} from './view-text.constants.js';
import { inlineLabel, inlineText } from './view-text-inline.utils.js';
import { safeLabel, safeText } from './view-text-safe.utils.js';
import type { ViewComponent, ViewComponentOf } from './view.types.js';

type Table = ViewComponentOf<'table'>;
type Cell = Table['rows'][number]['cells'][string];
type Align = NonNullable<Table['columns'][number]['align']>;

/** The length of a text in code points: not in terminal cells, so wide characters count as one. */
function width(text: string): number {
  return Array.from(text).length;
}

/** A cell as one line: whitespace collapsed, a component as its own text on one line. */
function cellText(params: {
  cell: Cell | undefined;
  render: (c: ViewComponent) => string;
}): string {
  const { cell, render } = params;
  let text = '';

  if (typeof cell === 'string') text = safeText(cell);
  else if (typeof cell === 'number' || typeof cell === 'boolean') text = String(cell);
  else if (Array.isArray(cell)) text = inlineText(cell);
  else if (cell !== undefined && cell !== null) text = render(cell);

  return text.replace(/\s+/g, ' ').trim();
}

/** Narrows the widest column, one code point at a time, until the table is `MAX_TABLE_TEXT_WIDTH`. */
function fitWidths(widths: readonly number[]): number[] {
  const fitted = [...widths];
  const borders = TABLE_COLUMN_SEPARATOR.length * Math.max(0, fitted.length - 1);
  let excess = fitted.reduce((sum, each) => sum + each, borders) - MAX_TABLE_TEXT_WIDTH;

  while (excess > 0) {
    const widest = Math.max(...fitted);

    if (widest <= 1) break;

    fitted[fitted.indexOf(widest)] = widest - 1;
    excess -= 1;
  }

  return fitted;
}

/** A text cut to `limit` code points with a visible mark, then padded to it as `align` says. */
function place(params: { text: string; limit: number; align: Align }): string {
  const { text, limit, align } = params;
  const characters = Array.from(text);
  const cut =
    characters.length > limit ? characters.slice(0, limit - 1).join('') + TABLE_CUT_MARK : text;
  const padding = Math.max(0, limit - width(cut));

  if (align === 'end') return ' '.repeat(padding) + cut;

  if (align === 'center') {
    return ' '.repeat(Math.floor(padding / 2)) + cut + ' '.repeat(Math.ceil(padding / 2));
  }

  return cut + ' '.repeat(padding);
}

function moreRows(count: number): string {
  return count === 1 ? '(1 more row)' : `(${count} more rows)`;
}

/**
 * A table as aligned plain text: the caption, a header, a rule, at most `MAX_TABLE_TEXT_ROWS`
 * rows and a `(N more rows)` line. Columns are separated by ` | `, the whole is at most
 * `MAX_TABLE_TEXT_WIDTH` code points wide (the widest column is cut first, with `…`), lines have
 * no trailing spaces. Column `format`, `sort` and `paging`, and a row's actions, are not text.
 */
export function tableText(params: {
  table: Table;
  render: (component: ViewComponent) => string;
}): string[] {
  const { table, render } = params;
  const caption = table.caption === undefined ? [] : [inlineLabel(table.caption)];

  if (table.columns.length === 0) return caption;

  if (table.rows.length === 0) {
    return [...caption, table.empty === undefined ? NO_ROWS_TEXT : inlineLabel(table.empty)];
  }

  const shown = table.rows.slice(0, MAX_TABLE_TEXT_ROWS);
  const body = shown.map((row) =>
    // An own read only: a column named `constructor` must not read `Object.prototype`.
    table.columns.map(({ key }) =>
      cellText({ cell: Object.hasOwn(row.cells, key) ? row.cells[key] : undefined, render }),
    ),
  );
  // Widths are measured on the sanitised text, the text that is printed.
  const labels = table.columns.map(({ label }) => safeLabel(label).replace(/\s+/g, ' ').trim());
  const natural = labels.map((label, index) =>
    Math.max(width(label), ...body.map((cells) => width(cells[index] ?? ''))),
  );
  const widths = fitWidths(natural);
  const line = (cells: readonly string[]) =>
    cells
      .map((text, index) =>
        place({ text, limit: widths[index] ?? 1, align: table.columns[index]?.align ?? 'start' }),
      )
      .join(TABLE_COLUMN_SEPARATOR)
      .trimEnd();
  const rule = widths.map((each) => '-'.repeat(each)).join(TABLE_RULE_SEPARATOR);
  const hidden = table.rows.length - shown.length;

  return [
    ...caption,
    line(labels),
    rule,
    ...body.map(line),
    ...(hidden > 0 ? [moreRows(hidden)] : []),
  ];
}
