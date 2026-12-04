import { describe, expect, it } from 'vitest';
import { describeFailedAnswers } from '@sheavly/worker-pool/testing/output-suite.fake';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { inlineWorker, testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import { runSpreadsheet } from '../../testing/spreadsheet-reader.fake.js';
import { buildTestXlsx } from '../../testing/xlsx-builder.fake.js';

const bytes = new Uint8Array(buildTestXlsx({ sheets: [{ name: 'S', rows: [['Hello reader']] }] }));
const track = useTrackedPools();
const MESSAGE = "import { parentPort } from 'node:worker_threads';";
const limits = { maxSheets: 50, maxRows: 100, maxColumns: 10, maxCellChars: 100, maxChars: 100 };

describe('what the spreadsheet worker says is checked', () => {
  it('is a real read in a real worker, and leaves none behind', async () => {
    const pool = track(testWorkerPool());

    expect(await runSpreadsheet({ pool, bytes })).toEqual({
      status: 'ok',
      text: 'Excel workbook, sheet count: 1.\n--- sheet 1 of 1: "S" ---\nHello reader',
    });
    expect(pool.liveWorkers).toBe(0);
  });

  const cases: [string, string][] = [
    ['an answer that is not one', "postMessage({ status: 'pwned' })"],
    ['a text that is not text', "postMessage({ status: 'ok', text: {} })"],
    ['no text at all', "postMessage({ status: 'ok' })"],
    ['a text longer than the cap', "postMessage({ status: 'ok', text: 'x'.repeat(101) })"],
  ];

  // Not a verdict on the file, so `failed` (never kept), not `unreadable`.
  describeFailedAnswers({
    cases,
    run: ({ pool, workerUrl }) => runSpreadsheet({ pool, bytes, settings: { limits, workerUrl } }),
  });

  it('takes a text within the cap, and the verdict unreadable, as they are', async () => {
    const pool = track(testWorkerPool());
    const post = (message: string) => inlineWorker(`${MESSAGE}parentPort.postMessage(${message});`);

    expect(
      await runSpreadsheet({
        pool,
        bytes,
        settings: { limits, workerUrl: post("{ status: 'ok', text: 'fine' }") },
      }),
    ).toEqual({ status: 'ok', text: 'fine' });
    expect(
      await runSpreadsheet({
        pool,
        bytes,
        settings: { limits, workerUrl: post("{ status: 'unreadable' }") },
      }),
    ).toEqual({ status: 'unreadable' });
  });
});
