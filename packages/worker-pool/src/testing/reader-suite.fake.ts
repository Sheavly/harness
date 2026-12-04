import { describe, expect, it, vi } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { WorkerPool } from '../worker-pool/worker-pool.service.js';
import type { FormatUnderTest, ReaderFormat } from './format-suite.types.js';
import { useTrackedPools } from './tracked-pools.fake.js';
import { inlineWorker, testWorkerPool } from './worker-pool.fake.js';

const MESSAGE = "import { parentPort } from 'node:worker_threads';";
const STALLED = inlineWorker('setInterval(() => {}, 1000);');
const never = new AbortController().signal;

/** The text of a read that has one, else an empty string. */
function textIn(read: object): string {
  return 'text' in read && typeof read.text === 'string' ? read.text : '';
}

/**
 * What the shared reader keeps of a read, for one format: only what holds for the file (its text, a
 * verdict of the worker), never a deadline, the memory limit, a crashed worker, a full queue or an
 * abort, so the next call tries again; and callers of the same bytes share one read.
 */
export function describeReaderKeeps(format: ReaderFormat): void {
  const track = useTrackedPools();
  const bytes = format.document(1);

  function readerWith(params: { workerUrl?: URL; pool?: WorkerPool } = {}) {
    const pool = track(params.pool ?? testWorkerPool());
    const run = vi.spyOn(pool, 'run');

    return { ...format.readerOver({ pool, workerUrl: params.workerUrl }), pool, run };
  }

  describe(`what a ${format.label} read keeps`, () => {
    it('does not keep a timeout: the next call reads again and gets the text', async () => {
      const { reader, cache, run } = readerWith();

      run.mockResolvedValueOnce({ status: 'timeout' });

      expect(await reader.read({ key: 'a', input: bytes, signal: never })).toEqual({ retry: true });
      expect(cache.entries).toBe(0);
      expect(textIn(await reader.read({ key: 'a', input: bytes, signal: never }))).toContain(
        format.marker(1),
      );
      expect(cache.entries).toBe(1);
      await reader.read({ key: 'a', input: bytes, signal: never });
      expect(run).toHaveBeenCalledTimes(2);
    });

    it.each(['memory', 'failed'] as const)('does not keep %s', async (status) => {
      const { reader, cache, run } = readerWith();

      run.mockResolvedValueOnce({ status });

      expect(await reader.read({ key: 'a', input: bytes, signal: never })).toEqual({ retry: true });
      expect(cache.entries).toBe(0);
    });

    it('keeps the reader’s own verdicts, so a hostile file costs one read and not one per call', async () => {
      for (const status of format.verdicts) {
        const { reader, cache, run } = readerWith({
          workerUrl: inlineWorker(`${MESSAGE}parentPort.postMessage({ status: '${status}' });`),
        });

        for (let call = 0; call < 3; call += 1) {
          expect(await reader.read({ key: 'a', input: bytes, signal: never })).toEqual({
            failure: status,
          });
        }

        expect(cache.entries).toBe(1);
        expect(run).toHaveBeenCalledTimes(1);
      }
    });

    it('does not keep a refusal because the queue is full', async () => {
      const pool = testWorkerPool({ maxWorkers: 1, maxQueued: 0 });
      const { reader, cache } = readerWith({ pool, workerUrl: STALLED });
      const holder = new AbortController();
      const held = reader
        .read({ key: 'a', input: bytes, signal: holder.signal })
        .catch((caughtError: unknown) => caughtError);

      await vi.waitFor(() => expect(pool.liveWorkers).toBe(1));

      expect(await reader.read({ key: 'b', input: bytes, signal: never })).toEqual({ retry: true });
      expect(cache.entries).toBe(0);
      holder.abort(new Error('done'));
      await held;
    });

    it('shares one read between callers of the same bytes', async () => {
      const { reader, run } = readerWith();
      const reads = await Promise.all(
        Array.from({ length: 5 }, () => reader.read({ key: 'same', input: bytes, signal: never })),
      );

      expect(run).toHaveBeenCalledTimes(1);
      expect(new Set(reads.map((read) => JSON.stringify(read))).size).toBe(1);
      expect(textIn(reads[0] ?? {})).toContain(format.marker(1));
      expect(reader.inFlight).toBe(0);
    });
  });
}

/** What the attachment type of a format does over the shared reader: its cache, its fixed failure, its aborts. */
export function describeTypeBehaviour(format: FormatUnderTest): void {
  const track = useTrackedPools();
  const bytes = format.document(1);

  function typeWith() {
    const pool = track(testWorkerPool());
    const { reader, cache } = format.readerOver({ pool });

    return { pool, cache, type: format.type(reader) };
  }

  async function textOf(params: {
    type: ReturnType<typeof typeWith>['type'];
    bytes: Uint8Array;
    signal?: AbortSignal;
  }) {
    const { type, bytes: file, signal = never } = params;

    return await type.toText?.({ bytes: file, mediaType: format.mediaType, signal });
  }

  describe(`the ${format.label} type over the shared reader`, () => {
    it('takes its media type under its own name, and nothing else', () => {
      const { type } = typeWith();

      expect(type.name).toBe(format.typeName);
      expect(type.mediaTypes).toEqual([format.mediaType]);
    });

    it('reads a file once however many model calls present it, keyed by the bytes and not the name', async () => {
      const { type, pool } = typeWith();
      const run = vi.spyOn(pool, 'run');

      const first = await textOf({ type, bytes });
      const second = await textOf({ type, bytes: Uint8Array.from(bytes) });

      expect(first).toContain(format.marker(1));
      expect(second).toBe(first);
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('reads different bytes again', async () => {
      const { type, pool } = typeWith();
      const run = vi.spyOn(pool, 'run');

      await textOf({ type, bytes: format.document(1) });
      await textOf({ type, bytes: format.document(2) });

      expect(run).toHaveBeenCalledTimes(2);
    });

    it('keeps a failure too: an unreadable file costs one read, and fails as the type’s fixed error with nothing the reader said', async () => {
      const { type, pool } = typeWith();
      const run = vi.spyOn(pool, 'run');
      const failure = await textOf({ type, bytes: format.unreadable.bytes }).catch(
        (caughtError: unknown) => caughtError,
      );

      await expect(textOf({ type, bytes: format.unreadable.bytes })).rejects.toThrow(
        format.unreadable.message,
      );
      expect(run).toHaveBeenCalledTimes(1);
      expect(failure).toBeInstanceOf(AttachmentError);
      expect(failure).toMatchObject({
        reason: 'invalid_attachment',
        message: format.unreadable.message,
      });
      expect(String((failure as Error).stack)).not.toMatch(/worker_threads|zlib|unpdf|pdfjs/u);
      expect((failure as AttachmentError).cause).toBeUndefined();
    });

    it('does not keep an abort: the next call reads the file', async () => {
      const { type, pool } = typeWith();
      const run = vi.spyOn(pool, 'run');
      const controller = new AbortController();

      controller.abort(new Error('stopped'));

      await expect(textOf({ type, bytes, signal: controller.signal })).rejects.toThrow('stopped');
      expect(await textOf({ type, bytes })).toContain(format.marker(1));
      expect(run).toHaveBeenCalledTimes(1);
    });
  });
}
