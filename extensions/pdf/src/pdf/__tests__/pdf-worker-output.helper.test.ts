import { describe, expect, it } from 'vitest';
import { describeFailedAnswers } from '@sheavly/worker-pool/testing/output-suite.fake';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { inlineWorker, testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { runPdf } from '../../testing/pdf-reader.fake.js';

const bytes = new Uint8Array(buildTestPdf({ pages: ['Hello world'] }));
const track = useTrackedPools();
const MESSAGE = "import { parentPort } from 'node:worker_threads';";

describe('a PDF through the shared pool', () => {
  it('is read in a real worker and leaves none behind', async () => {
    const pool = track(testWorkerPool());

    expect(await runPdf({ pool, bytes })).toEqual({
      status: 'ok',
      totalPages: 1,
      pages: ['Hello world'],
    });
    expect(pool.liveWorkers).toBe(0);
  });

  it('is handed its bytes by copy: the caller’s view stays whole', async () => {
    const pool = track(testWorkerPool());

    await runPdf({ pool, bytes });

    expect(bytes.byteLength).toBeGreaterThan(0);
  });
});

describe('what the PDF worker says is checked', () => {
  const cases: [string, string][] = [
    ['an answer that is not one', "postMessage({ status: 'pwned' })"],
    ['a page that is not text', "postMessage({ status: 'ok', totalPages: 1, pages: [{}] })"],
    [
      'more pages than were asked for',
      "postMessage({ status: 'ok', totalPages: 999, pages: new Array(999).fill('') })",
    ],
    ['a negative page count', "postMessage({ status: 'ok', totalPages: -1, pages: [] })"],
    ['no page at all', "postMessage({ status: 'ok', totalPages: 0, pages: [] })"],
    [
      'a page count that is not whole',
      "postMessage({ status: 'ok', totalPages: 1.5, pages: ['a'] })",
    ],
    [
      'fewer pages claimed than sent',
      "postMessage({ status: 'ok', totalPages: 1, pages: ['a', 'b'] })",
    ],
    [
      'a page longer than the cap',
      "postMessage({ status: 'ok', totalPages: 1, pages: ['x'.repeat(101)] })",
    ],
    [
      'pages that together pass the cap',
      "postMessage({ status: 'ok', totalPages: 3, pages: ['x'.repeat(60), 'x'.repeat(60)] })",
    ],
  ];

  // Not a verdict on the file, so `failed` (never kept), not `unreadable`. The cap is 100 characters.
  const limits = { maxPages: 200, maxChars: 100, maxImagePixels: 1000 };

  describeFailedAnswers({
    cases,
    run: ({ pool, workerUrl }) => runPdf({ pool, bytes, settings: { limits, workerUrl } }),
  });

  it.each(['encrypted', 'unreadable'])(
    'takes the parser’s own verdict %s as it is',
    async (status) => {
      const pool = track(testWorkerPool());
      const workerUrl = inlineWorker(`${MESSAGE}parentPort.postMessage({ status: '${status}' });`);

      expect(await runPdf({ pool, bytes, settings: { workerUrl } })).toEqual({ status });
    },
  );
});
