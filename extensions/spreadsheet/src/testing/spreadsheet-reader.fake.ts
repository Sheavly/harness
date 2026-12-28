import { OutcomeCache } from '@sheavly/worker-pool/worker-pool/outcome-cache.service';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import type {
  SpreadsheetOutcome,
  SpreadsheetReader,
  SpreadsheetReaderSettings,
} from '../spreadsheet/spreadsheet.types.js';
import {
  newSpreadsheetReader,
  spreadsheetJobOf,
} from '../spreadsheet/spreadsheet-reader.helper.js';

/**
 * A reader over a test pool (its own, or `settings.pool`) with a small cache, any setting of which
 * a test replaces. The pool and the cache are returned so a test sees workers and what was kept.
 */
export function testSpreadsheetReader(settings: SpreadsheetReaderSettings = {}): {
  reader: SpreadsheetReader;
  pool: WorkerPool;
  cache: OutcomeCache<SpreadsheetOutcome>;
} {
  const pool = settings.pool ?? testWorkerPool();
  const cache =
    settings.cache ??
    new OutcomeCache<SpreadsheetOutcome>({ maxEntries: 8, maxSize: 1_000_000, sizeOf: () => 1 });

  // No remembered timeouts unless a test asks: the shared suites read a timing-out file twice.
  const { cacheTimeoutMs = 0 } = settings;

  return {
    reader: newSpreadsheetReader({ ...settings, pool, cache, cacheTimeoutMs }),
    pool,
    cache,
  };
}

/**
 * Runs `bytes` through `pool` as a workbook job (no reader, no cache): what a worker answers for it.
 * A worker is cut off by the earlier of its deadline and the call's budget, so a test that gives a
 * slow machine more time raises both.
 */
export function runSpreadsheet(params: {
  pool: WorkerPool;
  bytes: Uint8Array;
  signal?: AbortSignal;
  settings?: Omit<SpreadsheetReaderSettings, 'pool' | 'cache'>;
  budgetMs?: number;
}) {
  const { pool, bytes, signal = new AbortController().signal, settings, budgetMs } = params;
  const job = spreadsheetJobOf(settings)(bytes);

  return pool.run({ job: budgetMs === undefined ? job : { ...job, budgetMs }, signal });
}
