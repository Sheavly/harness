import type {
  WorkerJob,
  WorkerResourceLimits,
} from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import { SPREADSHEET_CALL_BUDGET_MS } from './spreadsheet.constants.js';
import type {
  SpreadsheetLimits,
  SpreadsheetWorkerInput,
  SpreadsheetWorkerOutput,
} from './spreadsheet.types.js';
import { parseWorkerOutput } from './spreadsheet-output.validator.js';

/** The job that reads the text of `bytes` in the spreadsheet worker: its file, caps, heap limits and the check of its answer. */
export function spreadsheetJobFor(params: {
  bytes: Uint8Array;
  workerUrl: URL;
  limits: SpreadsheetLimits;
  resourceLimits: WorkerResourceLimits;
  deadlineMs: number;
}): WorkerJob<SpreadsheetWorkerOutput> {
  const { bytes, workerUrl, limits, resourceLimits, deadlineMs } = params;
  const input: SpreadsheetWorkerInput = { bytes, limits };

  return {
    workerUrl,
    workerData: input,
    resourceLimits,
    deadlineMs,
    budgetMs: SPREADSHEET_CALL_BUDGET_MS,
    parseOutput: (value) => parseWorkerOutput({ value, limits }),
  };
}
