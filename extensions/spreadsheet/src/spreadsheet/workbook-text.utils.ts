// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import {
  SHARED_STRINGS_PART,
  SHEET_MAX_SCANNED_BYTES,
  SHEET_MAX_SCANNED_ITEMS,
  SHEET_NAME_MAX_CHARS,
  STYLES_PART,
  WORKBOOK_MAX_SCANNED_BYTES,
  WORKBOOK_MAX_SCANNED_CELLS,
  WORKBOOK_MAX_SCANNED_ITEMS,
  WORKBOOK_PART,
  WORKBOOK_RELS_PART,
} from './spreadsheet.constants.ts';
import {
  renderOmittedNote,
  renderSheetMarker,
  renderSheetName,
  renderSheetsOmittedNote,
  renderWorkbookHeader,
  SCAN_LIMIT_NOTE,
  SHEET_EMPTY_LINE,
  STRINGS_LIMIT_NOTE,
  WORKBOOK_EMPTY_LINE,
} from './spreadsheet.prompt.ts';
import type {
  PartRead,
  SharedStrings,
  SheetContext,
  SheetInfo,
  SpreadsheetLimits,
  WorkbookInfo,
  XmlScanBudget,
} from './spreadsheet.types.ts';
import { readSharedStrings } from './shared-strings.utils.ts';
import { readSheet } from './sheet-rows.utils.ts';
import { readDateStyles } from './styles.utils.ts';
import { readWorkbook, readWorksheetTargets } from './workbook-xml.utils.ts';
import { readZipDirectory } from './zip-directory.utils.ts';
import { createPartReader } from './zip-parts.utils.ts';

/** The lines of one sheet of the list, and whether the text's budget ran out in it. */
type SheetBlock = { lines: string[]; spent: boolean };

/** What every sheet of a workbook is read with, besides the budget left for its text. */
type WorkbookParts = {
  workbook: WorkbookInfo;
  targets: ReadonlyMap<string, string>;
  shared: SharedStrings;
  dateStyles: ReadonlySet<number>;
};

/**
 * The data of an optional part, `undefined` when it is not in the zip; `null` when it is there and
 * cannot be read: damaged, or past the inflate budget, which is no reason to show its cells with
 * the wrong strings or dates.
 */
function optionalPart(read: PartRead): Buffer | undefined | null {
  if (read.part === 'ok') return read.data;

  return read.part === 'missing' ? undefined : null;
}

/**
 * Everything a sheet needs from the rest of the workbook: the sheets and the date system, where
 * each sheet's data is, the shared strings and the date styles. `undefined` for a workbook whose
 * own part (`xl/workbook.xml`) or any part it names that is in the zip cannot be read: a damaged
 * part, or one past the inflate budget, is an unreadable workbook, a part that is absent is an
 * empty one (no strings, no styles).
 */
function readParts(params: {
  readPart: (name: string) => PartRead;
  limits: SpreadsheetLimits;
  scan: XmlScanBudget;
}): WorkbookParts | undefined {
  const { readPart, limits, scan } = params;
  const workbookPart = readPart(WORKBOOK_PART);

  if (workbookPart.part !== 'ok') return undefined;

  const rels = optionalPart(readPart(WORKBOOK_RELS_PART));
  const strings = optionalPart(readPart(SHARED_STRINGS_PART));
  const styles = optionalPart(readPart(STYLES_PART));

  if (rels === null || strings === null || styles === null) return undefined;

  const workbook = readWorkbook({ data: workbookPart.data, budget: scan });
  const targets = rels
    ? readWorksheetTargets({ data: rels, budget: scan })
    : new Map<string, string>();
  // The styles before the strings: the strings are the part that may use the whole budget and be
  // cut (a refused workbook is the worse answer than one whose strings are partly missing).
  const dateStyles = styles ? readDateStyles({ data: styles, budget: scan }) : new Set<number>();
  const shared = strings
    ? readSharedStrings({ data: strings, maxCellChars: limits.maxCellChars, budget: scan })
    : { strings: [], truncated: false };

  // A part the XML scanner refuses refuses the workbook: it is never read in part.
  if (!workbook || !targets || !shared || !dateStyles) return undefined;

  return { workbook, targets, shared, dateStyles };
}

/** What a read of the sheets goes on with: the workbook's parts, how to read one, the caps, and the cells it may still read. */
type WorkbookRun = {
  parts: WorkbookParts;
  readPart: (name: string) => PartRead;
  limits: SpreadsheetLimits;
  cellsLeft: number;
  /** What the workbook may still be scanned for, shared by every part of it (the sheets' share is what the strings and styles left). */
  scan: XmlScanBudget;
};

/** Whether the work a workbook may cost is spent: no sheet after it is read. */
function workSpent(run: WorkbookRun): boolean {
  return run.cellsLeft <= 0 || run.scan.items <= 0 || run.scan.bytes <= 0;
}

/** Where a sheet sits in the list and what the text may still take, besides the run. */
type SheetPlace = {
  index: number;
  total: number;
  sheet: SheetInfo;
  budgetChars: number;
  run: WorkbookRun;
};

/**
 * The lines of one shown sheet under its marker, and whether the text's budget ran out in it;
 * `undefined` when the sheet's XML is refused, which refuses the workbook.
 */
function shownSheet(place: SheetPlace): SheetBlock | undefined {
  const { index, total, sheet, budgetChars, run } = place;
  const { parts, readPart, limits } = run;
  const quotedName = renderSheetName({ name: sheet.name, limit: SHEET_NAME_MAX_CHARS });
  const marker = (kind: 'shown' | 'unreadable' | 'not read') =>
    renderSheetMarker({ index, total, quotedName, kind });
  const target =
    sheet.relationship === undefined ? undefined : parts.targets.get(sheet.relationship);
  const part = workSpent(run) || target === undefined ? undefined : readPart(target);

  if (workSpent(run)) return { lines: [marker('not read')], spent: false };

  if (part === undefined || part.part === 'missing' || part.part === 'damaged') {
    return { lines: [marker('unreadable')], spent: false };
  }

  if (part.part === 'budget') return { lines: [marker('not read')], spent: false };

  const context: SheetContext = {
    shared: parts.shared,
    dateStyles: parts.dateStyles,
    date1904: parts.workbook.date1904,
    maxRows: limits.maxRows,
    maxColumns: limits.maxColumns,
    maxCellChars: limits.maxCellChars,
    budgetChars,
    maxCells: run.cellsLeft,
    scan: {
      items: Math.min(SHEET_MAX_SCANNED_ITEMS, run.scan.items),
      bytes: Math.min(SHEET_MAX_SCANNED_BYTES, run.scan.bytes),
    },
  };
  const reading = readSheet({ data: part.data, context });

  if (reading === undefined) return undefined;

  run.cellsLeft -= reading.scannedCells;
  run.scan.items -= reading.scannedItems;
  run.scan.bytes -= reading.scannedBytes;

  const omitted = reading.omittedRows > 0 || reading.omittedColumns > 0;
  const note = renderOmittedNote({
    rows: reading.omittedRows,
    columns: reading.omittedColumns,
    maxRows: limits.maxRows,
    maxColumns: limits.maxColumns,
  });

  return {
    lines: [
      marker('shown'),
      ...(reading.lines.length > 0 ? reading.lines : [SHEET_EMPTY_LINE]),
      ...(omitted ? [note] : []),
      ...(reading.scanLimit ? [SCAN_LIMIT_NOTE] : []),
    ],
    spent: reading.budgetSpent,
  };
}

/** The lines of one sheet of the list: a hidden sheet is one line, a shown one its rows. */
function sheetLines(place: SheetPlace): SheetBlock | undefined {
  const { index, total, sheet } = place;

  if (!sheet.hidden) return shownSheet(place);

  const quotedName = renderSheetName({ name: sheet.name, limit: SHEET_NAME_MAX_CHARS });

  return { lines: [renderSheetMarker({ index, total, quotedName, kind: 'hidden' })], spent: false };
}

/**
 * The text form of a workbook, from its bytes alone: a header line with the sheet count, then each
 * sheet in the order the workbook lists them under a marker line with its number and its quoted
 * name, the rows after it as tab-separated cells (the first row with something in it is normally
 * the header). A hidden sheet is one line saying so and its cells are not read. Everything is
 * bounded: the zip's directory, the inflated bytes (per part and in all), the sheets, rows,
 * columns and characters of one cell, and the text in all (cut to `limits.maxChars`, one past the
 * core's cap, so the core says it cut). `undefined` for a workbook that cannot be read: the caller
 * answers a fixed message, never anything of the file.
 */
export function workbookText(params: {
  bytes: Uint8Array;
  limits: SpreadsheetLimits;
}): string | undefined {
  const { bytes, limits } = params;
  const directory = readZipDirectory(bytes);

  if (!directory.ok) return undefined;

  const readPart = createPartReader({
    bytes: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    directory: directory.directory,
  });
  const scan: XmlScanBudget = {
    items: WORKBOOK_MAX_SCANNED_ITEMS,
    bytes: WORKBOOK_MAX_SCANNED_BYTES,
  };
  const parts = readParts({ readPart, limits, scan });

  if (parts === undefined) return undefined;

  const { sheets } = parts.workbook;

  if (sheets.length === 0) return WORKBOOK_EMPTY_LINE;

  const readSheets = Math.min(sheets.length, limits.maxSheets);
  const lines = [renderWorkbookHeader({ sheets: sheets.length, readSheets })];
  const run: WorkbookRun = {
    parts,
    readPart,
    limits,
    cellsLeft: WORKBOOK_MAX_SCANNED_CELLS,
    scan,
  };
  let chars = lines[0]?.length ?? 0;

  for (const [position, sheet] of sheets.slice(0, readSheets).entries()) {
    const block = sheetLines({
      index: position + 1,
      total: sheets.length,
      sheet,
      budgetChars: limits.maxChars - chars,
      run,
    });

    if (block === undefined) return undefined;

    lines.push(...block.lines);
    chars += block.lines.reduce((sum, line) => sum + line.length + 1, 0);

    if (block.spent) break;
  }

  if (sheets.length > readSheets) {
    lines.push(
      renderSheetsOmittedNote({ omitted: sheets.length - readSheets, maxSheets: limits.maxSheets }),
    );
  }

  if (parts.shared.truncated) lines.push(STRINGS_LIMIT_NOTE);

  return lines.join('\n').slice(0, limits.maxChars);
}
