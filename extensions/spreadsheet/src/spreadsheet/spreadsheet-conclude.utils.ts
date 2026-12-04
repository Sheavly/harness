import type { PoolFailure } from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import { SPREADSHEET_FAILURE_CACHEABLE } from './spreadsheet.constants.js';
import type {
  SpreadsheetCacheableFailure,
  SpreadsheetFailureStatus,
  SpreadsheetRead,
  SpreadsheetWorkerOutput,
} from './spreadsheet.types.js';

function isCacheable(status: SpreadsheetFailureStatus): status is SpreadsheetCacheableFailure {
  return SPREADSHEET_FAILURE_CACHEABLE[status];
}

/** What a finished read means for the file: what holds for it (kept), or `retry`. */
export function concludeSpreadsheet(
  output: SpreadsheetWorkerOutput | PoolFailure,
): SpreadsheetRead {
  if (output.status === 'ok') return { text: output.text };

  return isCacheable(output.status) ? { failure: output.status } : { retry: true };
}
