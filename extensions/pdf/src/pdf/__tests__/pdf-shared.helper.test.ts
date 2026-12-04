import { afterEach, describe, expect, it } from 'vitest';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { ingestAttachment } from '@sheavly/core/attachment/ingest.helper';
import { presentMessages } from '@sheavly/core/attachment/present.helper';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { inlineWorker, testPool } from '../../testing/pdf-pool.fake.js';
import { PdfTextCache } from '../pdf-cache.service.js';
import type { PdfWorkerPool } from '../pdf-pool.service.js';
import { PdfReader } from '../pdf-reader.service.js';
import { createPdfExtension } from '../pdf.helper.js';
import {
  PDF_CALL_BUDGET_MS,
  PDF_DEADLINE_MS,
  PDF_MAX_QUEUED,
  PDF_MAX_WORKERS,
  PDF_QUEUE_WAIT_MS,
} from '../pdf.constants.js';
import { PDF_RETRY_LINE } from '../pdf.prompt.js';
import { pdfType } from '../pdf-type.helper.js';

// The core's `TEXT_FORM_TIMEOUT_MS`, which the core does not export. The test below presents through
// the real core with its default, so it fails if the core's time and these literals part ways.
const CORE_TEXT_FORM_TIMEOUT_MS = 10_000;
const MESSAGE = "import { parentPort } from 'node:worker_threads';";
const STALLED = inlineWorker('setInterval(() => {}, 1000);');
const SLOW_OK = inlineWorker(
  `${MESSAGE}setTimeout(() => parentPort.postMessage({ status: 'ok', totalPages: 1, pages: ['ok'] }), 150);`,
);
const pools: PdfWorkerPool[] = [];

function readerOver(pool: PdfWorkerPool): PdfReader {
  pools.push(pool);

  return new PdfReader({ pool, cache: new PdfTextCache({ maxEntries: 16, maxChars: 1_000_000 }) });
}

/** A run: the extension activated on its own host, its one type, and what ends it. */
async function activated(reader?: PdfReader) {
  const host = new ExtensionHost({ extensions: [createPdfExtension({ reader })] });
  const { contributions, failed } = await host.activate({ signal: new AbortController().signal });
  const type = contributions.attachmentTypes[0];

  if (failed.length > 0 || !type?.toText) throw new Error('the pdf extension did not activate');

  return { host, toText: type.toText.bind(type) };
}

function pdfNumber(index: number): Uint8Array {
  return new Uint8Array(buildTestPdf({ pages: [`document ${String(index)}`] }));
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

describe('one reader for every run of a process', () => {
  it('keeps the workers of two runs to the pool’s bound, never more than 2 alive across both', async () => {
    const pool = testPool({ maxWorkers: PDF_MAX_WORKERS, maxQueued: 16, workerUrl: SLOW_OK });
    const reader = readerOver(pool);
    const first = await activated(reader);
    const second = await activated(reader);
    let most = 0;
    const timer = setInterval(() => {
      most = Math.max(most, pool.liveWorkers);
    }, 5);
    const signal = new AbortController().signal;
    const texts = [first, second, first, second, first, second].map((run, index) =>
      run.toText({ bytes: pdfNumber(index), mediaType: 'application/pdf', signal }),
    );

    await Promise.all(texts).finally(() => clearInterval(timer));

    expect(most).toBe(PDF_MAX_WORKERS);
    expect(pool.liveWorkers).toBe(0);
    // A run that ends leaves the shared reader to the app that made it.
    expect(await first.host.deactivate()).toEqual([]);
    expect(
      await second.toText({ bytes: pdfNumber(9), mediaType: 'application/pdf', signal }),
    ).toContain('ok');
  });

  it('shares what one run read with the other: the same bytes are parsed once', async () => {
    const pool = testPool({ workerUrl: SLOW_OK });
    const reader = readerOver(pool);
    const first = await activated(reader);
    const second = await activated(reader);
    const signal = new AbortController().signal;
    const bytes = pdfNumber(1);

    await first.toText({ bytes, mediaType: 'application/pdf', signal });

    expect(reader.inFlight).toBe(0);
    expect(await second.toText({ bytes, mediaType: 'application/pdf', signal })).toContain('ok');
  });

  it('stops every worker when the app closes the reader, and a later read is the retry note', async () => {
    const pool = testPool({ workerUrl: STALLED });
    const reader = readerOver(pool);
    const { toText } = await activated(reader);
    const controller = new AbortController();
    const reading = toText({
      bytes: pdfNumber(1),
      mediaType: 'application/pdf',
      signal: controller.signal,
    });

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pool.liveWorkers).toBe(1);
    await reader.close();

    expect(await reading).toBe(PDF_RETRY_LINE);
    expect(pool.liveWorkers).toBe(0);
    expect(
      await toText({
        bytes: pdfNumber(2),
        mediaType: 'application/pdf',
        signal: controller.signal,
      }),
    ).toBe(PDF_RETRY_LINE);
  });

  it('works with no reader given: the extension makes its own and stops it when the run ends', async () => {
    const { host, toText } = await activated();
    const text = await toText({
      bytes: pdfNumber(7),
      mediaType: 'application/pdf',
      signal: new AbortController().signal,
    });

    expect(text).toContain('document 7');
    expect(await host.deactivate()).toEqual([]);
  });
});

describe('the time a read may take against the core’s', () => {
  it('keeps the literals inside the core’s time', () => {
    expect(PDF_QUEUE_WAIT_MS).toBeLessThan(PDF_CALL_BUDGET_MS);
    expect(PDF_CALL_BUDGET_MS).toBeLessThan(CORE_TEXT_FORM_TIMEOUT_MS);
    expect(PDF_DEADLINE_MS).toBeLessThan(CORE_TEXT_FORM_TIMEOUT_MS);
    expect(PDF_MAX_QUEUED).toBe(16);
  });

  it('answers a PDF that waits behind stalled parses with the retry note before the core’s abort', async () => {
    // Two parses that never answer hold both workers (for the production deadline); the PDF
    // presented waits the production queue bound, then is answered, inside the core's default time.
    const pool = testPool({
      maxWorkers: PDF_MAX_WORKERS,
      maxQueued: PDF_MAX_QUEUED,
      queueWaitMs: PDF_QUEUE_WAIT_MS,
      deadlineMs: PDF_DEADLINE_MS,
      workerUrl: STALLED,
    });
    const reader = readerOver(pool);
    const type = pdfType({ reader });
    const types = new AttachmentTypes([type]);
    const signal = new AbortController().signal;

    // Left running: closing the pool when the test ends stops them.
    for (const index of [100, 101]) {
      type
        .toText?.({ bytes: pdfNumber(index), mediaType: 'application/pdf', signal })
        .catch((caughtError: unknown) => caughtError);
    }

    const store = new MemoryAttachments();
    const attachment = await ingestAttachment({
      types,
      store,
      input: {
        mediaType: 'application/pdf',
        name: 'doc.pdf',
        data: Buffer.from(pdfNumber(1)).toString('base64'),
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(pool.liveWorkers).toBe(PDF_MAX_WORKERS);

    const started = performance.now();
    const presented = await presentMessages({
      types,
      store,
      native: [],
      messages: [{ role: 'user', content: '', attachments: [attachment] }],
    });
    const waited = performance.now() - started;
    const content = presented
      .map((message) => ('content' in message ? message.content : ''))
      .join('\n');

    expect(content).toContain(PDF_RETRY_LINE);
    expect(content).not.toContain('took too long');
    expect(waited).toBeLessThan(CORE_TEXT_FORM_TIMEOUT_MS);
  }, 30_000);
});
