import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { describeCostlyReads } from '@sheavly/worker-pool/testing/costly-suite.fake';
import { maxEventLoopDelayMs } from '@sheavly/worker-pool/testing/event-loop.fake';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import { spreadsheetFormat } from '../../testing/spreadsheet-format.fake.js';
import { cellSpamWorkbook } from '../../testing/spreadsheet-hostile.fake.js';
import { runSpreadsheet } from '../../testing/spreadsheet-reader.fake.js';
import { buildTestXlsx } from '../../testing/xlsx-builder.fake.js';
import type { TestSheet } from '../../testing/xlsx-builder.types.js';
import type { SpreadsheetWorkerOutput } from '../spreadsheet.types.js';

const MIB = 1_048_576;
/** Past the cells a workbook is read for (1,500,000): the sheet is read as far as the budget, and the rest is counted. */
const SPAM_CELLS = 1_800_000;
const track = useTrackedPools();

function poolWith(): WorkerPool {
  return track(testWorkerPool());
}

async function read(params: { pool: WorkerPool; bytes: Uint8Array; signal?: AbortSignal }) {
  return await runSpreadsheet(params);
}

/** The text of an answer that has one. */
function textOf(output: SpreadsheetWorkerOutput | { status: string }): string {
  return 'text' in output ? output.text : '';
}

const BOMB =
  '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]>';

describe('a workbook that tries an XML attack', () => {
  it('is unreadable, quickly, for a billion laughs in a sheet, in the shared strings, in the workbook part or in the styles', async () => {
    const pool = poolWith();

    for (const workbook of [
      { sheets: [{ name: 'x', rows: [['a']], head: BOMB }] },
      {
        sheets: [{ name: 'x', rows: [['a']] }],
        sharedStringsXml: `${BOMB}<sst><si><t>&lol3;</t></si></sst>`,
      },
      { sheets: [{ name: 'x', rows: [['a']] }], workbookXml: `${BOMB}<workbook/>` },
    ]) {
      const started = performance.now();

      expect(await read({ pool, bytes: buildTestXlsx(workbook) })).toEqual({
        status: 'unreadable',
      });
      expect(performance.now() - started).toBeLessThan(3000);
    }
  });

  it('is unreadable for XML nested past the bound, and for a tag no workbook has', async () => {
    const pool = poolWith();
    const nested: TestSheet = {
      name: 'x',
      head: `${'<a>'.repeat(200)}${'</a>'.repeat(200)}`,
      rows: [['a']],
    };
    const longTag: TestSheet = { name: 'x', head: `<a b="${'x'.repeat(70_000)}"/>`, rows: [['a']] };

    for (const sheet of [nested, longTag]) {
      expect(await read({ pool, bytes: buildTestXlsx({ sheets: [sheet] }) })).toEqual({
        status: 'unreadable',
      });
    }
  });
});

describe('a workbook that tries to be larger than it looks', () => {
  it('shows a part that inflates past what its directory declared as unreadable, and stops inflating at the declared size', async () => {
    const pool = poolWith();
    // 256 MiB of spaces in a few hundred KB, declared as a kilobyte: the inflate is held to the claim.
    const packed = deflateRawSync(Buffer.alloc(256 * MIB, 0x20));
    const bytes = buildTestXlsx({
      sheets: [
        { name: 'fine', rows: [['ok']] },
        { name: 'bomb', rows: [] },
      ],
      omit: ['xl/worksheets/sheet2.xml'],
      extra: [{ name: 'xl/worksheets/sheet2.xml', data: '', packed, declaredUncompressed: 1024 }],
    });
    const before = process.memoryUsage().rss;
    const started = performance.now();
    const output = await read({ pool, bytes });

    expect(textOf(output)).toContain('--- sheet 2 of 2: "bomb" could not be read ---');
    expect(textOf(output)).toContain('ok');
    expect(performance.now() - started).toBeLessThan(3000);
    // Inflating it would have taken 256 MiB on top of the fixture itself.
    expect(process.memoryUsage().rss - before).toBeLessThan(128 * MIB);
  }, 60_000);

  it('is unreadable, without inflating anything, when the directory itself declares hundreds of MiB', async () => {
    const pool = poolWith();
    const packed = deflateRawSync(Buffer.alloc(256 * MIB, 0x20));
    const bytes = buildTestXlsx({
      sheets: [{ name: 'bomb', rows: [] }],
      omit: ['xl/worksheets/sheet1.xml'],
      extra: [
        { name: 'xl/worksheets/sheet1.xml', data: '', packed, declaredUncompressed: 256 * MIB },
      ],
    });
    const started = performance.now();

    expect(await read({ pool, bytes })).toEqual({ status: 'unreadable' });
    expect(performance.now() - started).toBeLessThan(2000);
  }, 60_000);

  it('keeps a million shared strings and no more when the file claims five million, and says some cells are empty', async () => {
    const pool = poolWith();
    const items = Array.from(
      { length: 1_200_000 },
      (_unused, index) => `<si><t>s${String(index)}</t></si>`,
    );
    const sharedStringsXml = `<sst count="5000000" uniqueCount="5000000">${items.join('')}</sst>`;
    const cell = (reference: string, index: number) =>
      `<c r="${reference}" t="s"><v>${String(index)}</v></c>`;
    const bytes = buildTestXlsx({
      sheets: [
        {
          name: 'S',
          sheetData: `<row r="1">${cell('A1', 5)}${cell('B1', 1_100_000)}${cell('C1', 999_999)}</row>`,
        },
      ],
      sharedStringsXml,
    });
    const started = performance.now();
    const text = textOf(await read({ pool, bytes })).split('\n');

    expect(text[2]).toBe('s5\t\ts999999');
    expect(text.at(-1)).toContain('some text cells of this workbook are shown empty');
    expect(performance.now() - started).toBeLessThan(8000);
  }, 60_000);
});

describe('a workbook that is cheap to send and costly to read', () => {
  it('is read to the end, event loop free and no worker left, when a sheet is millions of empty cells', async () => {
    const pool = poolWith();
    const reading = read({ pool, bytes: cellSpamWorkbook(SPAM_CELLS) });
    const stall = await maxEventLoopDelayMs(reading);
    const text = textOf(await reading);

    expect(stall).toBeLessThan(1000);
    expect(pool.liveWorkers).toBe(0);
    expect(text).toContain('--- this sheet has no cell values ---');
    expect(text).toContain('more rows not shown');
    // The cells it was allowed to read were spent on the first sheet: the next one is not read.
    expect(text).toContain(
      '--- sheet 2 of 2: "after" is not read: the workbook is larger than the limits allow ---',
    );
  }, 60_000);

  it('is read to the end when a sheet is a million empty rows', async () => {
    const pool = poolWith();
    const rows = Array.from(
      { length: 1_000_000 },
      (_unused, index) => `<row r="${String(index + 1)}"/>`,
    );
    const bytes = buildTestXlsx({
      sheets: [
        { name: 'rows', sheetData: rows.join('') },
        { name: 'after', rows: [['next']] },
      ],
    });
    const output = await read({ pool, bytes });

    expect(textOf(output)).toContain(
      '--- sheet 1 of 2: "rows" ---\n--- this sheet has no cell values ---',
    );
    expect(textOf(output)).toContain('next');
  }, 60_000);
});

// An abort mid-read terminates the worker, and the deadline ends the read with the event loop free,
// on a sheet of 1,800,000 empty cells.
describeCostlyReads(spreadsheetFormat);
