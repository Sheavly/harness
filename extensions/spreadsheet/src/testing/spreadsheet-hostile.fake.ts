import { randomBytes } from 'node:crypto';
import { buildTestXlsx } from './xlsx-builder.fake.js';
import type { TestSheet } from './xlsx-builder.types.js';

/**
 * A workbook with more text than the core keeps: four sheets of 10,000 rows of 190 characters. Not
 * repeats of one text, since a workbook that compresses a thousand to one is refused by `inspect`.
 */
export function largeWorkbook(): Buffer {
  const rows = Array.from({ length: 10_000 }, () => [randomBytes(95).toString('hex')]);
  const sheets = Array.from({ length: 4 }, (_unused, index) => ({
    name: `s${String(index)}`,
    rows,
  }));

  return buildTestXlsx({ sheets });
}

/**
 * A sheet of `count` self-closing cells with scattered references: little to show and a lot to
 * read. The references come from a fixed sequence, so the file does not compress a thousand to one
 * (which the directory refuses) and the test is the same every time.
 */
function cellSpam(count: number): TestSheet {
  let seed = 12_345;
  const next = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

    return seed;
  };
  const cells = Array.from({ length: count }, () => `<c r="A${String(next())}" s="1"/>`);

  return { name: 'spam', sheetData: `<row r="1">${cells.join('')}</row>` };
}

/** A workbook that costs seconds to read: a sheet of `count` empty cells, then a sheet with a value. */
export function cellSpamWorkbook(count: number): Buffer {
  return buildTestXlsx({ sheets: [cellSpam(count), { name: 'after', rows: [['next']] }] });
}
