import { OutcomeCache } from '@sheavly/worker-pool/worker-pool/outcome-cache.service';
import { WORKER_POOL_DEFAULTS } from '@sheavly/worker-pool/worker-pool/worker-pool.constants';
import { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import type { WorkerJob } from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import { WorkerReader } from '@sheavly/worker-pool/worker-pool/worker-reader.service';
import { workerFileUrl } from '@sheavly/worker-pool/worker-pool/worker-url.utils';
import {
  SPREADSHEET_CACHE_MAX_CHARS,
  SPREADSHEET_CACHE_MAX_ENTRIES,
  SPREADSHEET_CACHE_TIMEOUT_MS,
  SPREADSHEET_DEADLINE_MS,
  SPREADSHEET_WORKER_FILE,
  SPREADSHEET_WORKER_LIMITS,
} from './spreadsheet.constants.js';
import type {
  SpreadsheetOutcome,
  SpreadsheetReader,
  SpreadsheetReaderSettings,
  SpreadsheetWorkerOutput,
} from './spreadsheet.types.js';
import { concludeSpreadsheet } from './spreadsheet-conclude.utils.js';
import { spreadsheetJobFor } from './spreadsheet-job.utils.js';
import { spreadsheetLimits } from './spreadsheet-limits.utils.js';

/** How much a kept outcome weighs in the cache: the characters of its text, a failure nothing. */
function weightOf(outcome: SpreadsheetOutcome): number {
  return 'text' in outcome ? outcome.text.length : 0;
}

/** The job for a workbook's bytes under `settings`, each of which defaults to production's. */
export function spreadsheetJobOf(
  settings: Omit<SpreadsheetReaderSettings, 'pool' | 'cache'> = {},
): (bytes: Uint8Array) => WorkerJob<SpreadsheetWorkerOutput> {
  const {
    deadlineMs = SPREADSHEET_DEADLINE_MS,
    limits = spreadsheetLimits(),
    resourceLimits = { ...SPREADSHEET_WORKER_LIMITS },
    workerUrl = workerFileUrl({ from: import.meta.url, file: SPREADSHEET_WORKER_FILE }),
  } = settings;

  return (bytes) => spreadsheetJobFor({ bytes, workerUrl, limits, resourceLimits, deadlineMs });
}

/**
 * A reader of workbooks over `settings.pool` (the process's one shared pool) or, given none, a pool
 * of its own with the default bounds. The job, its limits and the parent-side check of what the
 * worker posts are this format's; the pool, the cache and the sharing of identical reads are the
 * worker-pool package's. Every setting defaults to production's: a test passes smaller ones.
 */
export function newSpreadsheetReader(settings: SpreadsheetReaderSettings = {}): SpreadsheetReader {
  const {
    pool = new WorkerPool({ ...WORKER_POOL_DEFAULTS }),
    cache = new OutcomeCache<SpreadsheetOutcome>({
      maxEntries: SPREADSHEET_CACHE_MAX_ENTRIES,
      maxSize: SPREADSHEET_CACHE_MAX_CHARS,
      sizeOf: weightOf,
    }),
    cacheTimeoutMs = SPREADSHEET_CACHE_TIMEOUT_MS,
  } = settings;

  return new WorkerReader({
    pool,
    cache,
    cacheTimeoutMs,
    jobFor: spreadsheetJobOf(settings),
    conclude: concludeSpreadsheet,
  });
}
