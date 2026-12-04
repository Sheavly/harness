import { describe, expect, it } from 'vitest';
import type { SheetContext } from '../spreadsheet.types.js';
import { readSheet } from '../sheet-rows.utils.js';

function context(overrides: Partial<SheetContext> = {}): SheetContext {
  return {
    shared: { strings: ['zero', 'one'], truncated: false },
    dateStyles: new Set([1]),
    date1904: false,
    maxRows: 100,
    maxColumns: 10,
    maxCellChars: 100,
    budgetChars: 1_000_000,
    maxCells: 1_000_000,
    scan: { items: 10_000_000, bytes: 100_000_000 },
    ...overrides,
  };
}

function read(xml: string, overrides?: Partial<SheetContext>) {
  return readSheet({ data: Buffer.from(xml), context: context(overrides) });
}

describe('reading one worksheet', () => {
  it('reads the rows in the order the file has them, by the column of each cell’s reference', () => {
    const reading = read(
      '<sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="C1" s="1"><v>45000</v></c></row><row r="2"><c r="B2"><v>5</v></c></row></sheetData>',
    );

    expect(reading?.lines).toEqual(['one\t\t2023-03-15', '\t5']);
    expect(reading?.omittedRows).toBe(0);
  });

  it('stops at the end of the cell data: what follows it (merged ranges, hyperlinks) is never read', () => {
    const reading = read(
      '<sheetData><row><c><v>1</v></c></row></sheetData><hyperlinks><hyperlink ref="A1" r:id="rId9"/></hyperlinks><!DOCTYPE x>',
    );

    expect(reading?.lines).toEqual(['1']);
  });

  it('says the sheet is refused when its XML is, never giving the rows before the refusal', () => {
    expect(read('<sheetData><row><c><v>1</v></c></row><!DOCTYPE x>')).toBeUndefined();
  });

  it('counts the rows past the row limit by a search of the bytes, and the columns past the limit by the widest cell', () => {
    const rows = Array.from(
      { length: 7 },
      (_unused, index) =>
        `<row r="${String(index + 1)}"><c r="L1"><v>${String(index)}</v></c><c r="A1"><v>x</v></c></row>`,
    );
    const reading = read(`<sheetData>${rows.join('')}</sheetData>`, { maxRows: 3 });

    expect(reading?.lines).toHaveLength(3);
    // The fourth row opened past the limit, and four more follow it: five rows left out.
    expect(reading?.omittedRows).toBe(4);
    expect(reading?.omittedColumns).toBe(2);
  });

  it('does not count another element that starts with row, such as rowBreaks, as a row', () => {
    const reading = read(
      '<sheetData><row><c><v>1</v></c></row><row><c><v>2</v></c></row></sheetData><rowBreaks count="1"><brk id="1"/></rowBreaks>',
      { maxRows: 1 },
    );

    expect(reading?.omittedRows).toBe(1);
  });

  it('stops once it has read the cells it may, empty ones too, and says the limit stopped it, not that rows are left out', () => {
    const cells = '<c r="A1" s="1"/>'.repeat(1000);
    const reading = read(
      `<sheetData><row>${cells}</row><row><c><v>late</v></c></row></sheetData>`,
      {
        maxCells: 100,
      },
    );

    expect(reading?.lines).toEqual([]);
    expect(reading?.scannedCells).toBe(101);
    expect(reading?.scanLimit).toBe(true);
    expect(reading?.omittedRows).toBe(0);
  });

  it('stops at the number of rows a grid has, however empty they are', () => {
    const reading = read(`<sheetData>${'<row/>'.repeat(1_048_577)}</sheetData>`);

    expect(reading?.lines).toEqual([]);
    expect(reading?.omittedRows).toBeGreaterThanOrEqual(1);
  });

  it('counts a row in a comment or CDATA as a row, a limit the note accepts, and no further than the bytes allow', () => {
    const reading = read(
      '<sheetData><row><c><v>1</v></c></row><row><c><v>2</v></c></row><!-- <row> --></sheetData>',
      { maxRows: 1 },
    );

    expect(reading?.omittedRows).toBe(2);
  });

  it('stops reading rows when the text’s budget is spent, and says so', () => {
    const rows = Array.from(
      { length: 50 },
      () => '<row><c t="inlineStr"><is><t>xxxxxxxxxx</t></is></c></row>',
    );
    const reading = read(`<sheetData>${rows.join('')}</sheetData>`, { budgetChars: 100 });

    expect(reading?.budgetSpent).toBe(true);
    expect(reading?.lines.length).toBeLessThan(50);
  });
});
