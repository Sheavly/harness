import { OutcomeCache } from '@sheavly/worker-pool/worker-pool/outcome-cache.service';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import type { PdfOutcome, PdfReader, PdfReaderSettings } from '../pdf/pdf.types.js';
import { newPdfReader, pdfJobOf } from '../pdf/pdf-reader.helper.js';

/** Runs `bytes` through `pool` as a PDF job (no reader, no cache): what a worker answers for it. */
export function runPdf(params: {
  pool: WorkerPool;
  bytes: Uint8Array;
  signal?: AbortSignal;
  settings?: Omit<PdfReaderSettings, 'pool' | 'cache'>;
}) {
  const { pool, bytes, signal = new AbortController().signal, settings } = params;

  return pool.run({ job: pdfJobOf(settings)(bytes), signal });
}

/**
 * A reader over a test pool (its own, or `settings.pool`) with a small cache, any setting of which
 * a test replaces. The pool and the cache are returned so a test sees workers and what was kept.
 */
export function testPdfReader(
  settings: PdfReaderSettings & { pool?: WorkerPool | undefined } = {},
): { reader: PdfReader; pool: WorkerPool; cache: OutcomeCache<PdfOutcome> } {
  const pool = settings.pool ?? testWorkerPool();
  const cache =
    settings.cache ??
    new OutcomeCache<PdfOutcome>({ maxEntries: 8, maxSize: 1_000_000, sizeOf: () => 1 });

  // The timeout memory is off unless a test asks for it: the suites read one file twice and expect a worker.
  const { cacheTimeoutMs = 0 } = settings;

  return { reader: newPdfReader({ ...settings, pool, cache, cacheTimeoutMs }), pool, cache };
}
