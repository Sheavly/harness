import type { PoolFailure } from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import { PDF_FAILURE_CACHEABLE } from './pdf.constants.js';
import type {
  PdfCacheableFailure,
  PdfFailureStatus,
  PdfRead,
  PdfWorkerOutput,
} from './pdf.types.js';
import { renderPdfText } from './pdf-text.utils.js';

function isCacheable(status: PdfFailureStatus): status is PdfCacheableFailure {
  return PDF_FAILURE_CACHEABLE[status];
}

/** What a finished parse means for the file: what holds for it (kept), or `retry`. */
export function concludePdf(output: PdfWorkerOutput | PoolFailure): PdfRead {
  if (output.status === 'ok') {
    return { text: renderPdfText({ totalPages: output.totalPages, pages: output.pages }) };
  }

  return isCacheable(output.status) ? { failure: output.status } : { retry: true };
}
