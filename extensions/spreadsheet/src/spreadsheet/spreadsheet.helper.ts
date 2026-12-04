import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import type { SpreadsheetExtensionOptions, SpreadsheetReader } from './spreadsheet.types.js';
import { newSpreadsheetReader } from './spreadsheet-reader.helper.js';
import { spreadsheetType } from './spreadsheet-type.helper.js';

// src/spreadsheet/ and dist/spreadsheet/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * A reader of workbooks with the production bounds. An app creates ONE per process and passes it
 * to every `createSpreadsheetExtension`, not one per conversation, and gives it the process's one
 * `pool` (shared with the readers of other formats, the PDF's), so the workers that parse hostile
 * files are at most the pool's, whatever the mix. Given no pool the reader makes its own. Closing
 * the reader closes its pool, which terminates the workers still running: with a shared pool, the
 * app closes it once.
 */
export function createSpreadsheetReader(params: { pool?: WorkerPool } = {}): SpreadsheetReader {
  return newSpreadsheetReader({ pool: params.pool });
}

/**
 * The attachment type for Excel workbooks (.xlsx), for any run; it needs no service, tool or
 * setting. Given a `reader` (the app's one, from `createSpreadsheetReader`) it reads through that,
 * so every run of the process shares its few worker threads and its cache, and it leaves closing
 * it to the app. Given none it makes its own reader and stops it when the run ends: right for a
 * test or an app with one run, wrong for a server with many (each would have its own workers).
 */
export function createSpreadsheetExtension(options: SpreadsheetExtensionOptions = {}): Extension {
  const shared = options.reader;
  const reader = shared ?? createSpreadsheetReader();

  return defineExtension({
    manifest,
    activate: () => ({ attachmentTypes: [spreadsheetType({ reader })] }),
    deactivate: () => (shared ? undefined : reader.close()),
  });
}
