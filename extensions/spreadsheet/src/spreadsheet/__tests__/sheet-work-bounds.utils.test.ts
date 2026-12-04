import { describe, expect, it } from 'vitest';
import type { SheetContext } from '../spreadsheet.types.js';
import { readSheet } from '../sheet-rows.utils.js';

/** Shared strings that count every string looked up: what a cell that is shown costs, as a number, not a clock. */
function countingStrings(text: string): { strings: string[]; lookups: () => number } {
  let lookups = 0;
  const strings = new Proxy([text], {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/u.test(key)) lookups += 1;

      return Reflect.get(target, key, receiver) as unknown;
    },
  });

  return { strings, lookups: () => lookups };
}

function read(params: { xml: string; overrides?: Partial<SheetContext>; text?: string }) {
  const { xml, overrides, text = 'x'.repeat(2000) } = params;
  const counted = countingStrings(text);
  const context: SheetContext = {
    shared: { strings: counted.strings, truncated: false },
    dateStyles: new Set(),
    date1904: false,
    maxRows: 100,
    maxColumns: 200,
    maxCellChars: 2000,
    budgetChars: 1_000_000,
    maxCells: 1_000_000,
    scan: { items: 10_000_000, bytes: 100_000_000 },
    ...overrides,
  };

  return { reading: readSheet({ data: Buffer.from(xml), context }), lookups: counted.lookups };
}

describe('the work a worksheet costs', () => {
  it('never looks at the text of a cell past the last column shown, however many there are', () => {
    const cells = Array.from(
      { length: 20_000 },
      (_unused, index) => `<c r="GZ${String(index + 1)}" t="s"><v>0</v></c>`,
    );
    const { reading, lookups } = read({
      xml: `<sheetData><row>${cells.join('')}</row></sheetData>`,
    });

    expect(lookups()).toBe(0);
    expect(reading?.lines).toEqual([]);
    expect(reading?.omittedColumns).toBe(208 - 200);
  });

  it('keeps the widest column past the limit, so the note says how many columns are left out', () => {
    const { reading } = read({
      xml: '<sheetData><row><c r="A1"><v>1</v></c><c r="HC1"><v>2</v></c><c r="GZ1"><v>3</v></c></row></sheetData>',
    });

    expect(reading?.lines).toEqual(['1']);
    expect(reading?.omittedColumns).toBe(211 - 200);
  });

  it('looks at no string for cells with nothing in them, in as many rows as it likes', () => {
    const rows = Array.from(
      { length: 5000 },
      (_unused, index) =>
        `<row r="${String(index + 1)}"><c r="A${String(index + 1)}" s="1"/><c r="B${String(index + 1)}" t="s"/></row>`,
    );
    const { reading, lookups } = read({ xml: `<sheetData>${rows.join('')}</sheetData>` });

    expect(lookups()).toBe(0);
    expect(reading?.lines).toEqual([]);
    expect(reading?.scannedCells).toBe(10_000);
  });

  it('looks at no more cells of a row than it can show, so a row that repeats a cell makes no work', () => {
    const cells = '<c r="A1" t="s"><v>0</v></c>'.repeat(5000);
    const { reading, lookups } = read({
      xml: `<sheetData><row>${cells}</row><row>${cells}</row></sheetData>`,
      text: 'again',
      overrides: { maxColumns: 10 },
    });

    expect(lookups()).toBe(20);
    expect(reading?.lines).toEqual(['again', 'again']);
  });

  it('stops at the markup it may visit, whatever the markup is, and says the limit stopped it', () => {
    const flood = '<x/><y/>'.repeat(50_000);
    const { reading } = read({
      xml: `<sheetData><row>${flood}<c><v>late</v></c></row></sheetData>`,
      overrides: { scan: { items: 1000, bytes: 100_000_000 } },
    });

    expect(reading?.scanLimit).toBe(true);
    expect(reading?.scannedItems).toBe(1000);
    expect(reading?.lines).toEqual([]);
    expect(reading?.omittedRows).toBe(0);
  });

  it('stops at the bytes it may pass', () => {
    const { reading } = read({
      xml: `<sheetData><row>${'<x/>'.repeat(10_000)}</row></sheetData>`,
      overrides: { scan: { items: 10_000_000, bytes: 4000 } },
    });

    expect(reading?.scanLimit).toBe(true);
    expect(reading?.scannedBytes).toBeLessThan(4100);
  });

  it('spends what it used from the budget it is given, so the sheets after it share one', () => {
    const scan = { items: 10_000, bytes: 1_000_000 };

    read({ xml: '<sheetData><row><c><v>1</v></c></row></sheetData>', overrides: { scan } });

    expect(scan.items).toBeLessThan(10_000);
    expect(scan.bytes).toBeLessThan(1_000_000);
  });

  it('shows what it read before the limit', () => {
    const { reading } = read({
      xml: `<sheetData><row><c t="inlineStr"><is><t>kept</t></is></c></row><row>${'<x/>'.repeat(100)}</row></sheetData>`,
      overrides: { scan: { items: 40, bytes: 100_000_000 } },
    });

    expect(reading?.lines).toEqual(['kept']);
    expect(reading?.scanLimit).toBe(true);
  });
});
