import { visibleWidth } from '@earendil-works/pi-tui';
import { MAX_TABLE_COLUMNS } from '@sheavly/protocol/view/component.constants';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { SafeText } from '../render/terminal-text.types.js';
import { cutLine, terminalBlock, terminalLine } from './safe-lines.utils.js';
import { inlineWords, limitChars } from './view-bounds.utils.js';
import {
  SORT_MARKS,
  TABLE_COMPONENT_CELLS,
  TABLE_DEFAULT_PRIORITY,
  TABLE_EMPTY_CELL,
  TABLE_GAP_CELLS,
  TABLE_KEPT_PRIORITY,
  TABLE_MIN_COLUMN_CELLS,
  TABLE_RECORDS,
  TABLE_ROWS,
  TONE_MARK_CELLS,
} from './views.constants.js';
import type {
  TableCellContent,
  ViewTableColumn,
  TableData,
  TableLayout,
  TableRow,
} from './views.types.js';

/** A column and what it needs; `rigid` when the runtime draws a component in it, whose width is not known. */
type ColumnFit = { column: ViewTableColumn; natural: number; rigid: boolean };

/** The cell of `row` under the column `key`, as one escaped row of text or the component to draw. An own read only: a column named `constructor` must not read `Object.prototype`. */
export function cellOf(params: { row: TableRow; key: string }): TableCellContent {
  const { row, key } = params;
  const cell = Object.hasOwn(row.cells, key) ? row.cells[key] : undefined;

  if (cell === undefined || cell === null) {
    return { kind: 'text', text: terminalBlock(TABLE_EMPTY_CELL) };
  }

  if (typeof cell === 'string') {
    return { kind: 'text', text: terminalLine(limitChars({ text: cell })) };
  }

  if (typeof cell === 'number' || typeof cell === 'boolean') {
    return { kind: 'text', text: terminalBlock(String(cell)) };
  }

  if (Array.isArray(cell)) return { kind: 'text', text: terminalLine(inlineWords(cell)) };

  return { kind: 'component', component: cell };
}

function sortMarkOf(params: { table: TableData; column: ViewTableColumn }): string | undefined {
  const { table, column } = params;

  return table.sort?.by === column.key ? SORT_MARKS[table.sort.dir] : undefined;
}

/** A column's header as one row of at most `columns` cells: the label cut with `…`, the sort mark (`▲` ascending, `▼` descending) kept after it. */
export function headerText(params: {
  table: TableData;
  column: ViewTableColumn;
  columns: number;
}): SafeText {
  const { table, column, columns } = params;
  const mark = sortMarkOf({ table, column });
  const label = limitChars({ text: column.label });

  if (mark === undefined) return cutLine({ text: label, columns });

  return terminalBlock(`${cutLine({ text: label, columns: columns - 2 })} ${mark}`);
}

/** What a component in a cell is guessed to need: a text its own words (and a tone's mark); the rest, drawn by the runtime, a fixed share that wraps inside the column if it is too much. */
function componentWidth(component: ViewComponent): number {
  if (component.type !== 'text') return TABLE_COMPONENT_CELLS;

  return visibleWidth(terminalLine(inlineWords(component.content))) + TONE_MARK_CELLS;
}

/** What a column needs to show everything in it: its widest cell, header (and sort mark) included. */
function naturalWidth(params: {
  table: TableData;
  column: ViewTableColumn;
  rows: readonly TableRow[];
}): number {
  const { table, column, rows } = params;
  const header = visibleWidth(headerText({ table, column, columns: Number.MAX_SAFE_INTEGER }));
  const cells = rows.map((row) => {
    const cell = cellOf({ row, key: column.key });

    return cell.kind === 'text' ? visibleWidth(cell.text) : componentWidth(cell.component);
  });

  return Math.max(1, header, ...cells);
}

function priorityOf(column: ViewTableColumn): number {
  return column.priority ?? TABLE_DEFAULT_PRIORITY;
}

/** The least a column may be drawn in: a text column squeezes to a few cells, a column of components (a progress bar, a link) keeps the width it was guessed to need, so a table of them draws records before it breaks them over rows. */
function leastWidth(entry: ColumnFit): number {
  return entry.rigid ? entry.natural : Math.min(entry.natural, TABLE_MIN_COLUMN_CELLS);
}

function gapsOf(count: number): number {
  return TABLE_GAP_CELLS * Math.max(0, count - 1);
}

/** The place and priority of the column to give up first: the highest priority number, the rightmost among equals. */
function lowestPriority(kept: readonly ColumnFit[]): { at: number; priority: number } {
  let found = { at: -1, priority: 0 };

  kept.forEach(({ column }, at) => {
    const priority = priorityOf(column);

    if (priority >= found.priority) found = { at, priority };
  });

  return found;
}

/**
 * The columns that fit `width` with each at its least width, or `undefined` when even the
 * priority 1 columns do not. Columns of the lowest priority go first (priority 3, then 2), the
 * rightmost first among equals; priority 1 never does.
 */
function fittingEntries(params: {
  entries: readonly ColumnFit[];
  width: number;
}): ColumnFit[] | undefined {
  const { width } = params;
  const kept = [...params.entries];
  const needed = () => kept.reduce((sum, entry) => sum + leastWidth(entry), gapsOf(kept.length));

  while (needed() > width) {
    const { at, priority } = lowestPriority(kept);

    if (priority <= TABLE_KEPT_PRIORITY) return undefined;

    kept.splice(at, 1);
  }

  return kept;
}

/** Narrows the widest column a cell at a time, none below its least width, until the row is `width`. The entries fit, so it ends. */
function fitWidths(params: { entries: readonly ColumnFit[]; width: number }): number[] {
  const { entries, width } = params;
  const widths = entries.map(({ natural }) => natural);
  let excess = widths.reduce((sum, each) => sum + each, gapsOf(widths.length)) - width;

  while (excess > 0) {
    let widest = -1;

    widths.forEach((each, at) => {
      const entry = entries[at];
      const least = entry === undefined ? 0 : leastWidth(entry);

      if (each > least && (widest < 0 || each > (widths[widest] ?? 0))) widest = at;
    });

    if (widest < 0) break;

    widths[widest] = (widths[widest] ?? 1) - 1;
    excess -= 1;
  }

  return widths;
}

/**
 * How `table` is drawn in `width` cells: a grid of the columns that fit, the lowest priority left
 * out first (on `narrow` the runtime has already taken out the priority 3 columns), and records
 * only when even the priority 1 columns do not fit. A narrow table that fits is still a grid. At
 * most `MAX_TABLE_COLUMNS` columns are read and `TABLE_ROWS` rows drawn (`TABLE_RECORDS` as
 * records), so a hostile table costs what a drawn one does.
 */
export function tableLayout(params: { table: TableData; width: number }): TableLayout {
  const { table, width } = params;
  const columns = table.columns.slice(0, MAX_TABLE_COLUMNS);
  const records: TableLayout = {
    kind: 'records',
    columns,
    rows: table.rows.slice(0, TABLE_RECORDS),
  };

  const rows = table.rows.slice(0, TABLE_ROWS);
  const entries = columns.map((column) => ({
    column,
    natural: Math.min(naturalWidth({ table, column, rows }), width),
    rigid: rows.some((row) => cellOf({ row, key: column.key }).kind === 'component'),
  }));
  const kept = fittingEntries({ entries, width });

  if (kept === undefined) return records;

  return {
    kind: 'grid',
    columns: kept.map(({ column }) => column),
    widths: fitWidths({ entries: kept, width }),
    hidden: table.columns.length - kept.length,
    rows,
  };
}

/** The note for columns left out of a grid. */
export function hiddenColumnsNote(count: number): string {
  return `+${count} ${count === 1 ? 'column' : 'columns'} hidden`;
}

/** The note for rows not drawn. */
export function moreRowsNote(count: number): string {
  return `… ${count} more ${count === 1 ? 'row' : 'rows'}`;
}

/** Where the drawn rows stand in the table: they are the first `shown` of `total`, whatever page of it that is. */
export function pagingNote(params: { total: number; shown: number }): string {
  return `rows 1-${params.shown} of ${params.total}`;
}

/** The sort of a table as a note, for a layout that has no header to mark. */
export function sortNote(table: TableData): string | undefined {
  const column = table.columns.find(({ key }) => key === table.sort?.by);

  if (table.sort === undefined || column === undefined) return undefined;

  return `sorted by ${terminalLine(limitChars({ text: column.label }))} ${SORT_MARKS[table.sort.dir]}`;
}
