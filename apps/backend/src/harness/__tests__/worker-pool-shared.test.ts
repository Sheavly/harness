import { afterEach, describe, expect, it } from 'vitest';
import { createPdfReader } from '@sheavly/pdf/pdf/pdf.helper';
import { buildTestPdf } from '@sheavly/pdf/testing/pdf-builder.fake';
import { createSpreadsheetReader } from '@sheavly/spreadsheet/spreadsheet/spreadsheet.helper';
import { buildTestXlsx } from '@sheavly/spreadsheet/testing/xlsx-builder.fake';
import { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import { useHarnessFolder } from '../../testing/harness-folder.fake.js';

// A served backend makes ONE worker pool for the process and a reader per format over it, so the
// workers that parse hostile files are at most the pool's, whatever the mix of formats.
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const signal = new AbortController().signal;
let pool: WorkerPool | undefined;
const { harnessWith } = useHarnessFolder({ prefix: 'worker-pool-shared-' });

afterEach(async () => {
  await pool?.close();
});

const harnessOver = (workerPool: WorkerPool) =>
  harnessWith({
    pdfReader: createPdfReader({ pool: workerPool }),
    spreadsheetReader: createSpreadsheetReader({ pool: workerPool }),
  });

/** The text form the harness's type for `mediaType` gives `bytes`, or an empty text when it has none. */
async function textOf(params: {
  harness: Awaited<ReturnType<typeof harnessOver>>;
  mediaType: string;
  bytes: Uint8Array;
}): Promise<string> {
  const { harness, mediaType, bytes } = params;

  return (
    (await harness.attachmentTypes.find(mediaType)?.toText?.({ bytes, mediaType, signal })) ?? ''
  );
}

/** A workbook that takes a moment to read: a sheet of many empty cells with scattered references. */
function slowWorkbook(): Buffer {
  let seed = 12_345;
  const cells = Array.from({ length: 800_000 }, () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

    return `<c r="A${String(seed)}" s="1"/>`;
  });

  return buildTestXlsx({
    sheets: [
      {
        name: 'slow',
        sheetData: `<row r="1">${cells.join('')}</row><row r="2"><c r="A2" t="inlineStr"><is><t>done</t></is></c></row>`,
      },
    ],
  });
}

describe('the worker pool of a backend', () => {
  it('is one bound for a PDF and a workbook together: with one worker, they are read one after the other', async () => {
    pool = new WorkerPool({ maxWorkers: 1, maxQueued: 4, queueWaitMs: 8000 });

    const harness = await harnessOver(pool);
    let most = 0;
    const watcher = setInterval(() => {
      most = Math.max(most, pool?.liveWorkers ?? 0);
    }, 5);
    const reads = [
      textOf({ harness, mediaType: XLSX, bytes: slowWorkbook() }),
      textOf({
        harness,
        mediaType: 'application/pdf',
        bytes: new Uint8Array(buildTestPdf({ pages: ['after the workbook'] })),
      }),
      textOf({
        harness,
        mediaType: 'application/pdf',
        bytes: new Uint8Array(buildTestPdf({ pages: ['and another'] })),
      }),
    ];
    const texts = await Promise.all(reads).finally(() => clearInterval(watcher));

    expect(texts[0]).toContain('done');
    expect(texts[1]).toContain('after the workbook');
    expect(texts[2]).toContain('and another');
    // Never two at once: a pool per format would have made that two.
    expect(most).toBe(1);
    expect(pool.liveWorkers).toBe(0);
    harness.sessions.end({ id: harness.mainSession.id, state: 'completed' });
  }, 60_000);

  it('leaves no worker behind when the app closes the pool, and a read after that is a retry note for both formats', async () => {
    pool = new WorkerPool({ maxWorkers: 2, maxQueued: 4, queueWaitMs: 5000 });

    const harness = await harnessOver(pool);
    const sheet = harness.attachmentTypes.find(XLSX);
    const pdf = harness.attachmentTypes.find('application/pdf');
    const running = sheet?.toText?.({ bytes: slowWorkbook(), mediaType: XLSX, signal });

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(pool.liveWorkers).toBe(1);
    await pool.close();

    expect(await running).toContain('could not be read right now');
    expect(pool.liveWorkers).toBe(0);
    expect(
      await pdf?.toText?.({
        bytes: new Uint8Array(buildTestPdf({ pages: ['x'] })),
        mediaType: 'application/pdf',
        signal,
      }),
    ).toContain('could not be read right now');
    harness.sessions.end({ id: harness.mainSession.id, state: 'completed' });
  }, 60_000);

  it('is made by the harness itself when none is given, so one run works alone', async () => {
    const harness = await harnessWith();
    const text = await harness.attachmentTypes.find(XLSX)?.toText?.({
      bytes: buildTestXlsx({ sheets: [{ name: 'alone', rows: [['one run']] }] }),
      mediaType: XLSX,
      signal,
    });

    expect(text).toContain('one run');
    harness.sessions.end({ id: harness.mainSession.id, state: 'completed' });
  });
});
