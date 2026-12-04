import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import {
  PDF_CACHE_MAX_CHARS,
  PDF_CACHE_MAX_ENTRIES,
  PDF_DEADLINE_MS,
  PDF_MAX_QUEUED,
  PDF_MAX_WORKERS,
  PDF_WORKER_LIMITS,
} from './pdf.constants.js';
import { PdfTextCache } from './pdf-cache.service.js';
import { PdfWorkerPool } from './pdf-pool.service.js';
import { pdfType, pdfWorkerLimits } from './pdf-type.helper.js';

// src/pdf/ and dist/pdf/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * The attachment type for PDF files, for any run. It holds a pool of at most `PDF_MAX_WORKERS`
 * worker threads that parse the documents and a small cache of what they extracted; it needs no
 * service, tool or setting, and stops its workers when the run ends.
 */
export function createPdfExtension(): Extension {
  const pool = new PdfWorkerPool({
    maxWorkers: PDF_MAX_WORKERS,
    maxQueued: PDF_MAX_QUEUED,
    deadlineMs: PDF_DEADLINE_MS,
    limits: pdfWorkerLimits(),
    resourceLimits: { ...PDF_WORKER_LIMITS },
  });
  const cache = new PdfTextCache({
    maxEntries: PDF_CACHE_MAX_ENTRIES,
    maxChars: PDF_CACHE_MAX_CHARS,
  });

  return defineExtension({
    manifest,
    activate: () => ({ attachmentTypes: [pdfType({ pool, cache })] }),
    deactivate: () => pool.close(),
  });
}
