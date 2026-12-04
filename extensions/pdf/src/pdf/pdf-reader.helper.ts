import { OutcomeCache } from '@sheavly/worker-pool/worker-pool/outcome-cache.service';
import { WORKER_POOL_DEFAULTS } from '@sheavly/worker-pool/worker-pool/worker-pool.constants';
import { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import type { WorkerJob } from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import { WorkerReader } from '@sheavly/worker-pool/worker-pool/worker-reader.service';
import { workerFileUrl } from '@sheavly/worker-pool/worker-pool/worker-url.utils';
import {
  PDF_CACHE_MAX_CHARS,
  PDF_CACHE_MAX_ENTRIES,
  PDF_CACHE_TIMEOUT_MS,
  PDF_DEADLINE_MS,
  PDF_WORKER_FILE,
  PDF_WORKER_LIMITS,
} from './pdf.constants.js';
import type { PdfOutcome, PdfReader, PdfReaderSettings, PdfWorkerOutput } from './pdf.types.js';
import { concludePdf } from './pdf-conclude.utils.js';
import { pdfJobFor } from './pdf-job.utils.js';
import { pdfWorkerLimits } from './pdf-limits.utils.js';

/** How much a kept outcome weighs in the cache: the characters of its text, a failure nothing. */
function weightOf(outcome: PdfOutcome): number {
  return 'text' in outcome ? outcome.text.length : 0;
}

/** The job for a PDF's bytes under `settings`, each of which defaults to production's. */
export function pdfJobOf(
  settings: Omit<PdfReaderSettings, 'pool' | 'cache'> = {},
): (bytes: Uint8Array) => WorkerJob<PdfWorkerOutput> {
  const {
    deadlineMs = PDF_DEADLINE_MS,
    limits = pdfWorkerLimits(),
    resourceLimits = { ...PDF_WORKER_LIMITS },
    workerUrl = workerFileUrl({ from: import.meta.url, file: PDF_WORKER_FILE }),
  } = settings;

  return (bytes) => pdfJobFor({ bytes, workerUrl, limits, resourceLimits, deadlineMs });
}

/**
 * A reader of PDFs over `settings.pool` (the process's one shared pool) or, given none, a pool of
 * its own with the default bounds. The job, its limits and the parent-side check of what the worker
 * posts are this format's; the pool, the cache and the sharing of identical parses are the
 * worker-pool package's. Every setting defaults to production's: a test passes smaller ones.
 */
export function newPdfReader(settings: PdfReaderSettings = {}): PdfReader {
  const {
    pool = new WorkerPool({ ...WORKER_POOL_DEFAULTS }),
    cache = new OutcomeCache<PdfOutcome>({
      maxEntries: PDF_CACHE_MAX_ENTRIES,
      maxSize: PDF_CACHE_MAX_CHARS,
      sizeOf: weightOf,
    }),
    cacheTimeoutMs = PDF_CACHE_TIMEOUT_MS,
  } = settings;

  return new WorkerReader({
    pool,
    cache,
    jobFor: pdfJobOf(settings),
    conclude: concludePdf,
    cacheTimeoutMs,
  });
}
