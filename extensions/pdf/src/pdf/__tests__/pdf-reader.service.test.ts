import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { inlineWorker, testPool } from '../../testing/pdf-pool.fake.js';
import { PdfTextCache } from '../pdf-cache.service.js';
import type { PdfWorkerPool } from '../pdf-pool.service.js';
import { PdfReader } from '../pdf-reader.service.js';
import type { PdfPoolOptions, PdfRead } from '../pdf.types.js';

/** The text of a read that has one, else an empty string. */
function textIn(read: PdfRead): string {
  return 'text' in read ? read.text : '';
}

const bytes = new Uint8Array(buildTestPdf({ pages: ['Hello reader'] }));
const never = new AbortController().signal;
const pools: PdfWorkerPool[] = [];
const MESSAGE = "import { parentPort } from 'node:worker_threads';";
const STALLED = inlineWorker('setInterval(() => {}, 1000);');
const SLOW_OK = inlineWorker(
  `${MESSAGE}setTimeout(() => parentPort.postMessage({ status: 'ok', totalPages: 1, pages: ['slow text'] }), 300);`,
);

function readerWith(overrides: Partial<PdfPoolOptions> = {}) {
  const pool = testPool(overrides);
  const cache = new PdfTextCache({ maxEntries: 8, maxChars: 1_000_000 });
  const run = vi.spyOn(pool, 'run');

  pools.push(pool);

  return { reader: new PdfReader({ pool, cache }), pool, cache, run };
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

describe('what a read keeps', () => {
  it('does not keep a timeout: the next call parses again and gets the text', async () => {
    const { reader, cache, run } = readerWith();

    run.mockResolvedValueOnce({ status: 'timeout' });

    expect(await reader.read({ key: 'a', bytes, signal: never })).toEqual({ retry: true });
    expect(cache.size).toBe(0);

    const again = await reader.read({ key: 'a', bytes, signal: never });

    expect(textIn(again)).toContain('Hello reader');
    expect(cache.size).toBe(1);
    expect(run).toHaveBeenCalledTimes(2);

    await reader.read({ key: 'a', bytes, signal: never });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each(['memory', 'failed'] as const)('does not keep %s', async (status) => {
    const { reader, cache, run } = readerWith();

    run.mockResolvedValueOnce({ status });

    expect(await reader.read({ key: 'a', bytes, signal: never })).toEqual({ retry: true });
    expect(cache.size).toBe(0);
  });

  it.each(['encrypted', 'unreadable'] as const)('keeps the parser’s verdict %s', async (status) => {
    const { reader, cache, run } = readerWith({
      workerUrl: inlineWorker(`${MESSAGE}parentPort.postMessage({ status: '${status}' });`),
    });

    expect(await reader.read({ key: 'a', bytes, signal: never })).toEqual({ failure: status });
    expect(await reader.read({ key: 'a', bytes, signal: never })).toEqual({ failure: status });
    expect(cache.size).toBe(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not keep a refusal because the queue is full', async () => {
    const { reader, cache } = readerWith({
      maxWorkers: 1,
      maxQueued: 0,
      workerUrl: STALLED,
    });
    const holder = new AbortController();
    const held = reader
      .read({ key: 'a', bytes, signal: holder.signal })
      .catch((caughtError: unknown) => caughtError);

    await vi.waitFor(() => expect(pools[0]?.liveWorkers).toBe(1));

    expect(await reader.read({ key: 'b', bytes, signal: never })).toEqual({ retry: true });
    expect(cache.size).toBe(0);
    holder.abort(new Error('done'));
    await held;
  });

  it('does not keep an abort', async () => {
    const { reader, cache } = readerWith({ workerUrl: STALLED });
    const controller = new AbortController();
    const read = reader
      .read({ key: 'a', bytes, signal: controller.signal })
      .catch((caughtError: unknown) => caughtError);

    controller.abort(new Error('stopped'));

    expect(await read).toMatchObject({ message: 'stopped' });
    expect(cache.size).toBe(0);
  });
});

describe('callers of the same bytes', () => {
  it('share one parse when they ask at the same time', async () => {
    const { reader, run } = readerWith();
    const reads = await Promise.all(
      Array.from({ length: 5 }, () => reader.read({ key: 'same', bytes, signal: never })),
    );

    expect(run).toHaveBeenCalledTimes(1);
    expect(new Set(reads.map((read) => JSON.stringify(read))).size).toBe(1);
    expect(textIn(reads[0] ?? { retry: true })).toContain('Hello reader');
    expect(reader.inFlight).toBe(0);
  });

  it('keep the parse when one of two aborts: the other still gets the text', async () => {
    const { reader, pool, run } = readerWith({ workerUrl: SLOW_OK });
    const leaving = new AbortController();
    const gone = reader
      .read({ key: 'k', bytes, signal: leaving.signal })
      .catch((caughtError: unknown) => caughtError);
    const staying = reader.read({ key: 'k', bytes, signal: never });

    await vi.waitFor(() => expect(pool.liveWorkers).toBe(1));
    leaving.abort(new Error('one left'));

    expect(await gone).toMatchObject({ message: 'one left' });
    expect(pool.liveWorkers).toBe(1);
    expect(textIn(await staying)).toContain('slow text');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('stop the parse, and terminate its worker, when the last one that waits aborts', async () => {
    const { reader, pool } = readerWith({ workerUrl: STALLED });
    const first = new AbortController();
    const second = new AbortController();
    const reads = [first, second].map((controller) =>
      reader
        .read({ key: 'k', bytes, signal: controller.signal })
        .catch((caughtError: unknown) => caughtError),
    );

    await vi.waitFor(() => expect(pool.liveWorkers).toBe(1));
    first.abort(new Error('first'));
    await reads[0];
    expect(pool.liveWorkers).toBe(1);

    second.abort(new Error('second'));

    expect(await reads[1]).toMatchObject({ message: 'second' });
    await vi.waitFor(() => expect(pool.liveWorkers).toBe(0));
    expect(reader.inFlight).toBe(0);
  });

  it('start a new parse for the same bytes after the last waiter aborted', async () => {
    const { reader, run } = readerWith();
    const controller = new AbortController();
    const aborted = reader
      .read({ key: 'k', bytes, signal: controller.signal })
      .catch((caughtError: unknown) => caughtError);

    controller.abort(new Error('early'));
    await aborted;

    expect(textIn(await reader.read({ key: 'k', bytes, signal: never }))).toContain('Hello reader');
    expect(run).toHaveBeenCalledTimes(2);
  });
});
