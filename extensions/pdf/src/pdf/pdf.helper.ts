import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import {
  PDF_CACHE_MAX_CHARS,
  PDF_CACHE_MAX_ENTRIES,
  PDF_DEADLINE_MS,
  PDF_MAX_QUEUED,
  PDF_MAX_WORKERS,
  PDF_QUEUE_WAIT_MS,
  PDF_WORKER_LIMITS,
} from './pdf.constants.js';
import type { PdfExtensionOptions } from './pdf.types.js';
import { PdfTextCache } from './pdf-cache.service.js';
import { pdfWorkerLimits } from './pdf-limits.utils.js';
import { PdfWorkerPool } from './pdf-pool.service.js';
import { PdfReader } from './pdf-reader.service.js';
import { pdfType } from './pdf-type.helper.js';

// src/pdf/ and dist/pdf/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * A reader over a pool and a cache with the production bounds: at most `PDF_MAX_WORKERS` worker
 * threads and `PDF_MAX_QUEUED` waiting parses in all, so an app creates ONE per process and passes
 * it to every `createPdfExtension`, not one per conversation. The app closes it (`close`) when the
 * process ends: that terminates the workers still running. Worst case memory is in
 * `PDF_MAX_WORKERS`.
 */
export function createPdfReader(): PdfReader {
  return new PdfReader({
    pool: new PdfWorkerPool({
      maxWorkers: PDF_MAX_WORKERS,
      maxQueued: PDF_MAX_QUEUED,
      queueWaitMs: PDF_QUEUE_WAIT_MS,
      deadlineMs: PDF_DEADLINE_MS,
      limits: pdfWorkerLimits(),
      resourceLimits: { ...PDF_WORKER_LIMITS },
    }),
    cache: new PdfTextCache({ maxEntries: PDF_CACHE_MAX_ENTRIES, maxChars: PDF_CACHE_MAX_CHARS }),
  });
}

/**
 * The attachment type for PDF files, for any run; it needs no service, tool or setting. Given a
 * `reader` (the app's one, from `createPdfReader`) it reads through that, so every run of the
 * process shares its few worker threads and its cache, and it leaves closing it to the app. Given
 * none it makes its own reader (2 workers at most, a small cache) and stops it when the run ends:
 * right for a test or an app with one run, wrong for a server with many (each would have its own
 * workers).
 */
export function createPdfExtension(options: PdfExtensionOptions = {}): Extension {
  const shared = options.reader;
  const reader = shared ?? createPdfReader();

  return defineExtension({
    manifest,
    activate: () => ({ attachmentTypes: [pdfType({ reader })] }),
    deactivate: () => (shared ? undefined : reader.close()),
  });
}
