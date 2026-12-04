import type {
  WorkerJob,
  WorkerResourceLimits,
} from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import { PDF_CALL_BUDGET_MS } from './pdf.constants.js';
import type { PdfWorkerLimits, PdfWorkerOutput } from './pdf.types.js';
import { parseWorkerOutput } from './pdf-output.validator.js';

/** The job that extracts the text of `bytes` in the PDF worker: its file, caps, heap limits and the check of its answer. */
export function pdfJobFor(params: {
  bytes: Uint8Array;
  workerUrl: URL;
  limits: PdfWorkerLimits;
  resourceLimits: WorkerResourceLimits;
  deadlineMs: number;
}): WorkerJob<PdfWorkerOutput> {
  const { bytes, workerUrl, limits, resourceLimits, deadlineMs } = params;

  return {
    workerUrl,
    workerData: { bytes, limits },
    resourceLimits,
    deadlineMs,
    budgetMs: PDF_CALL_BUDGET_MS,
    parseOutput: (value) => parseWorkerOutput({ value, limits }),
  };
}
