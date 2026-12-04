import { PDF_WORKER_LIMITS } from '../pdf/pdf.constants.js';
import type { PdfPoolOptions } from '../pdf/pdf.types.js';
import { PdfWorkerPool } from '../pdf/pdf-pool.service.js';
import { pdfWorkerLimits } from '../pdf/pdf-limits.utils.js';

/** A pool with the production settings, any of which a test replaces. */
export function testPool(overrides: Partial<PdfPoolOptions> = {}): PdfWorkerPool {
  return new PdfWorkerPool({
    maxWorkers: 2,
    maxQueued: 4,
    queueWaitMs: 5000,
    deadlineMs: 8000,
    limits: pdfWorkerLimits(),
    resourceLimits: { ...PDF_WORKER_LIMITS },
    ...overrides,
  });
}

/** A worker file written inline, as a `data:` URL, for the behaviours a real PDF cannot make on demand. */
export function inlineWorker(source: string): URL {
  return new URL(`data:text/javascript,${encodeURIComponent(source)}`);
}
