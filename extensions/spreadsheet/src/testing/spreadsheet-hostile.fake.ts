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

/**
 * A sheet of `count` tags that are no cells (`<x/>`, now and then `<y/>`): a few hundred KB zipped
 * and tens of MB inflated, with the noise that keeps its ratio under the directory's bound.
 */
export function tagFloodWorkbook(count: number): Buffer {
  let seed = 7;
  const tags = Array.from({ length: count }, () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

    return (seed >> 20) % 61 === 0 ? '<y/>' : '<x/>';
  });

  return buildTestXlsx({
    sheets: [{ name: 'flood', sheetData: `<row r="1">${tags.join('')}</row>` }],
  });
}

/**
 * A sheet of `count` cells that all show one shared string of 2,000 characters, in columns GZ to
 * HC: past the 200 a sheet shows, so none of them is shown and each is costly to show if it were.
 */
export function farStringsWorkbook(count: number): Buffer {
  const columns = ['GZ', 'HA', 'HB', 'HC'];
  const rows = Array.from({ length: Math.ceil(count / columns.length) }, (_unused, index) => {
    const row = String(index + 1);
    const cells = columns.map((column) => `<c r="${column}${row}" t="s"><v>0</v></c>`);

    return `<row r="${row}">${cells.join('')}</row>`;
  });

  return buildTestXlsx({
    sheets: [{ name: 'far', sheetData: rows.join('') }],
    sharedStringsXml: `<sst><si><t>${'abcdefghij'.repeat(200)}</t></si></sst>`,
  });
}

/** A workbook that costs seconds to read: a sheet of `count` empty cells, then a sheet with a value. */
export function cellSpamWorkbook(count: number): Buffer {
  return buildTestXlsx({ sheets: [cellSpam(count), { name: 'after', rows: [['next']] }] });
}
