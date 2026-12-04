import { describe, expect, it } from 'vitest';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import { ingestAttachment } from '@sheavly/core/attachment/ingest.helper';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { presentMessages } from '@sheavly/core/attachment/present.helper';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { WORKER_POOL_DEFAULTS } from '../worker-pool/worker-pool.constants.js';
import type { FormatReader, FormatUnderTest } from './format-suite.types.js';
import { useTrackedPools } from './tracked-pools.fake.js';
import { inlineWorker, testWorkerPool } from './worker-pool.fake.js';

// The core's `TEXT_FORM_TIMEOUT_MS`, which the core does not export. The suite presents through the
// real core with its default, so it fails if the core's time and a format's literals part ways.
const CORE_TEXT_FORM_TIMEOUT_MS = 10_000;
const STALLED = inlineWorker('setInterval(() => {}, 1000);');

/**
 * One reader for every run of a process, for one format: the workers of several runs stay within
 * the pool's bound, what one run read the other shares, closing the reader stops every worker and
 * later reads are the retry note, an extension given no reader makes and closes its own; and the
 * format's time literals stay inside the core's, so a read that waits behind stalled ones is
 * answered with the retry note before the core's own abort.
 */
export function describeSharedRuns(format: FormatUnderTest): void {
  const track = useTrackedPools();
  const signal = new AbortController().signal;
  const slowOk = inlineWorker(
    `import { parentPort } from 'node:worker_threads';setTimeout(() => parentPort.postMessage(${format.okMessage('ok')}), 150);`,
  );

  /** A run: the extension activated on its own host, its one type, and what ends it. */
  async function activated(reader?: FormatReader) {
    const host = new ExtensionHost({ extensions: [format.extension({ reader })] });
    const { contributions, failed } = await host.activate({ signal: new AbortController().signal });
    const type = contributions.attachmentTypes[0];

    if (failed.length > 0 || !type?.toText) throw new Error('the extension did not activate');

    return { host, toText: type.toText.bind(type) };
  }

  const read = (run: Awaited<ReturnType<typeof activated>>, index: number) =>
    run.toText({ bytes: format.document(index), mediaType: format.mediaType, signal });

  describe(`one ${format.label} reader for every run of a process`, () => {
    it('keeps the workers of two runs to the pool’s bound, never more than the bound alive across both', async () => {
      const pool = track(testWorkerPool({ ...WORKER_POOL_DEFAULTS }));
      const { reader } = format.readerOver({ pool, workerUrl: slowOk });
      const first = await activated(reader);
      const second = await activated(reader);
      let most = 0;
      const timer = setInterval(() => {
        most = Math.max(most, pool.liveWorkers);
      }, 5);
      const texts = [first, second, first, second, first, second].map((run, index) =>
        read(run, index),
      );

      await Promise.all(texts).finally(() => clearInterval(timer));

      expect(most).toBe(WORKER_POOL_DEFAULTS.maxWorkers);
      expect(pool.liveWorkers).toBe(0);
      // A run that ends leaves the shared reader to the app that made it.
      expect(await first.host.deactivate()).toEqual([]);
      expect(await read(second, 9)).toContain('ok');
    });

    it('shares what one run read with the other: the same bytes are read once', async () => {
      const { reader } = format.readerOver({ pool: track(testWorkerPool()), workerUrl: slowOk });
      const first = await activated(reader);
      const second = await activated(reader);

      await read(first, 1);

      expect(reader.inFlight).toBe(0);
      expect(await read(second, 1)).toContain('ok');
    });

    it('stops every worker when the app closes the reader, and a later read is the retry note', async () => {
      const pool = track(testWorkerPool());
      const { reader } = format.readerOver({ pool, workerUrl: STALLED });
      const run = await activated(reader);
      const reading = read(run, 1);

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(pool.liveWorkers).toBe(1);
      await reader.close();

      expect(await reading).toBe(format.retryLine);
      expect(pool.liveWorkers).toBe(0);
      expect(await read(run, 2)).toBe(format.retryLine);
    });

    it('works with no reader given: the extension makes its own and stops it when the run ends', async () => {
      const run = await activated();

      expect(await read(run, 7)).toContain(format.marker(7));
      expect(await run.host.deactivate()).toEqual([]);
    });
  });

  describe(`the time a ${format.label} read may take against the core’s`, () => {
    it('keeps the literals inside the core’s time', () => {
      expect(WORKER_POOL_DEFAULTS.queueWaitMs).toBeLessThan(format.budgets.callBudgetMs);
      expect(format.budgets.callBudgetMs).toBeLessThan(CORE_TEXT_FORM_TIMEOUT_MS);
      expect(format.budgets.deadlineMs).toBeLessThan(CORE_TEXT_FORM_TIMEOUT_MS);
    });

    it('answers a file that waits behind stalled reads with the retry note before the core’s abort', async () => {
      // Two reads that never answer hold both workers; the file presented waits the production
      // queue bound, then is answered, inside the core's default time.
      const pool = track(testWorkerPool({ ...WORKER_POOL_DEFAULTS }));
      const { reader } = format.readerOver({ pool, workerUrl: STALLED });
      const type = format.type(reader);
      const types = new AttachmentTypes([type]);

      // Left running: closing the pool when the test ends stops them.
      for (const index of [100, 101]) {
        type
          .toText?.({ bytes: format.document(index), mediaType: format.mediaType, signal })
          .catch((caughtError: unknown) => caughtError);
      }

      const store = new MemoryAttachments();
      const attachment = await ingestAttachment({
        types,
        store,
        input: {
          mediaType: format.mediaType,
          name: format.fileName,
          data: Buffer.from(format.document(1)).toString('base64'),
        },
      });

      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(pool.liveWorkers).toBe(WORKER_POOL_DEFAULTS.maxWorkers);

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

      expect(content).toContain(format.retryLine);
      expect(content).not.toContain('took too long');
      expect(waited).toBeLessThan(CORE_TEXT_FORM_TIMEOUT_MS);
    }, 30_000);
  });

  describe(`the ${format.label} extension`, () => {
    it('contributes its one type under its own name, as its manifest declares, and stops its workers when the run ends', async () => {
      const host = new ExtensionHost({ extensions: [format.extension({ reader: undefined })] });
      const { contributions, failed } = await host.activate({
        signal: new AbortController().signal,
      });

      expect(failed).toEqual([]);
      expect(contributions.attachmentTypes.map((each) => each.name)).toEqual([format.typeName]);
      expect(contributions.attachmentTypes[0]?.mediaTypes).toEqual([format.mediaType]);
      expect(await host.deactivate()).toEqual([]);
    });
  });
}
