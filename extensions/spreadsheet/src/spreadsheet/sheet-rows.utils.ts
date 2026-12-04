// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import { GRID_MAX_ROWS, ROW_TAG_ENDINGS } from './spreadsheet.constants.ts';
import type { SheetContext, SheetReading, SheetState, XmlTag } from './spreadsheet.types.ts';
import { cellShows } from './cell-value.utils.ts';
import { columnOf, rowLine } from './sheet-line.utils.ts';
import { scanXml } from './xml-scan.utils.ts';

function newState(): SheetState {
  return {
    cell: undefined,
    column: undefined,
    capture: undefined,
    inInline: false,
    phonetic: 0,
    row: new Map(),
    nextColumn: 1,
    rowShown: 0,
    widest: 0,
    lines: [],
    chars: 0,
    scannedRows: 0,
    scannedCells: 0,
    rowLimit: false,
    scanLimit: false,
    spent: false,
  };
}

/** A `c` element opens: its place on the row, its type and its style. A cell with no valid place is read and dropped. */
function openCell(params: { state: SheetState; tag: XmlTag }): void {
  const { state, tag } = params;
  const reference = tag.attributes.get('r');

  state.column = reference === undefined ? state.nextColumn : columnOf(reference);
  state.nextColumn = (state.column ?? state.nextColumn) + 1;
  state.cell = {
    type: tag.attributes.get('t'),
    style: Number(tag.attributes.get('s') ?? 0),
    value: '',
    formula: '',
    inline: '',
  };
}

/**
 * A `c` element closes: what it shows goes on the row when it shows anything and sits on the grid.
 * A cell that cannot be shown costs next to nothing: one with nothing in it, one past
 * `maxColumns` (only the widest such column is kept). A row has at most `maxColumns` cells that
 * can be shown, so past that many (a row that repeats its cells) the rest are not looked at, and
 * a row cannot make the work grow by repeating one.
 */
function finishCell(params: { state: SheetState; context: SheetContext }): void {
  const { state, context } = params;
  const { cell, column } = state;

  state.cell = undefined;
  state.capture = undefined;

  if (cell === undefined || column === undefined) return;

  if (cell.value === '' && cell.inline === '' && cell.formula === '') return;

  if (column > context.maxColumns) {
    state.widest = Math.max(state.widest, column);

    return;
  }

  if (state.rowShown >= context.maxColumns) return;

  state.rowShown += 1;

  const text = cellShows({
    cell,
    shared: context.shared,
    isDate: context.dateStyles.has(cell.style),
    date1904: context.date1904,
    maxCellChars: context.maxCellChars,
  });

  if (text !== '') state.row.set(column, text);
}

/** A row closes: when it has anything it is a line (empty rows are left out). Returns whether the text's budget is spent. */
function finishRow(params: { state: SheetState; context: SheetContext }): boolean {
  const { state, context } = params;

  if (state.row.size > 0) {
    const line = rowLine(state.row);

    state.lines.push(line);
    state.chars += line.length + 1;
    state.spent = state.chars > context.budgetChars;
    state.row.clear();
  }

  return state.spent;
}

/** What an opening tag means to the sheet; returns whether the read stops here. */
function openElement(params: { state: SheetState; tag: XmlTag; context: SheetContext }): boolean {
  const { state, tag, context } = params;

  switch (tag.name) {
    case 'row':
      state.nextColumn = 1;
      state.rowShown = 0;
      state.scannedRows += 1;
      state.rowLimit = state.lines.length >= context.maxRows || state.scannedRows > GRID_MAX_ROWS;

      return state.rowLimit;
    case 'c':
      state.scannedCells += 1;
      state.scanLimit = state.scannedCells > context.maxCells;

      if (!state.scanLimit) openCell({ state, tag });

      return state.scanLimit;
    case 'v':
      state.capture = 'value';

      return false;
    case 'f':
      state.capture = 'formula';

      return false;
    case 'is':
      state.inInline = true;

      return false;
    case 'rPh':
      state.phonetic += 1;

      return false;
    case 't':
      state.capture = state.inInline && state.phonetic === 0 ? 'inline' : state.capture;

      return false;
    default:
      return false;
  }
}

/** What a closing tag means to the sheet; returns whether the read stops here. */
function closeElement(params: { state: SheetState; name: string; context: SheetContext }): boolean {
  const { state, name, context } = params;

  switch (name) {
    case 'c':
      finishCell({ state, context });

      return false;
    case 'row':
      return finishRow({ state, context });
    case 'v':
    case 'f':
    case 't':
      state.capture = undefined;

      return false;
    case 'is':
      state.inInline = false;

      return false;
    case 'rPh':
      state.phonetic = Math.max(0, state.phonetic - 1);

      return false;
    // Everything a reader needs is in the cell data: merged ranges, hyperlinks and the rest follow it.
    case 'sheetData':
      return true;
    default:
      return false;
  }
}

/** Adds a text node to the value, formula or inline string being read; never past a cell's worth, so one cell cannot grow. */
function addText(params: { state: SheetState; text: string; context: SheetContext }): void {
  const { state, text, context } = params;
  const { cell, capture } = state;

  if (cell === undefined || capture === undefined) return;

  if (cell[capture].length <= context.maxCellChars) cell[capture] += text;
}

/**
 * How many `row` elements start at or after `from`, counted by a search of the bytes, never by
 * scanning: so it is a count of the text `<row` and not of elements (one inside a comment or CDATA
 * counts too), which only a hostile file can tell apart, and it only moves a number in a note. The
 * work is bounded as the scan is: it looks no further than `until` (where the scan's bytes would
 * have run out) and counts no more than a grid has rows.
 */
function countRows(params: { data: Buffer; from: number; until: number }): number {
  const { data, from, until } = params;
  const searched = data.subarray(0, Math.min(data.length, until));
  let count = 0;
  let at = searched.indexOf('<row', from);

  while (at >= 0 && count < GRID_MAX_ROWS) {
    if (ROW_TAG_ENDINGS.includes(searched.toString('latin1', at + 4, at + 5))) count += 1;

    at = searched.indexOf('<row', at + 4);
  }

  return count;
}

/**
 * The rows of one worksheet's XML as lines of tab-separated cells, from the cell data alone:
 * `sheetData`'s rows in the order the file has them, each cell by its reference's column, and
 * nothing allocated by what the sheet claims about itself (`dimension` is never read, a row or a
 * cell far out on the grid costs what one cell costs). Empty rows and cells are left out, up to
 * `context.maxRows` lines with at most `context.maxColumns` fields; the rows past the limit are
 * counted by a search of the bytes (`omittedRows`, an empty row counts as one) and the columns past
 * it by the widest cell seen in the rows that were read (`omittedColumns`). The read stops early
 * when the text's budget is spent, which `budgetSpent` says, and when a cap on the work is
 * reached (`context.maxCells` cells, `context.scan` markup or bytes, spent by the read), which
 * `scanLimit` says: the rest of the sheet is then neither read nor counted. `undefined` for a document the scanner
 * refuses (a DOCTYPE, a bound passed): the workbook is refused with it, never shown in part.
 */
export function readSheet(params: {
  data: Buffer;
  context: SheetContext;
}): SheetReading | undefined {
  const { data, context } = params;
  const state = newState();
  const { end, position, items } = scanXml({
    data,
    budget: context.scan,
    handlers: {
      onOpen: (tag) => openElement({ state, tag, context }),
      onClose: (name) => closeElement({ state, name, context }),
      onText: (text) => {
        addText({ state, text, context });

        return false;
      },
    },
  });

  if (end === 'refused') return undefined;

  return {
    lines: state.lines,
    omittedRows: state.rowLimit
      ? 1 + countRows({ data, from: position, until: position + context.scan.bytes })
      : 0,
    omittedColumns: Math.max(0, state.widest - context.maxColumns),
    scannedCells: state.scannedCells,
    scannedItems: items,
    scannedBytes: position,
    scanLimit: state.scanLimit || end === 'limit',
    budgetSpent: state.spent,
  };
}
