import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import type { PdfExtensionOptions, PdfReader } from './pdf.types.js';
import { newPdfReader } from './pdf-reader.helper.js';
import { pdfType } from './pdf-type.helper.js';

// src/pdf/ and dist/pdf/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * A reader of PDFs with the production bounds. An app creates ONE per process and passes it to
 * every `createPdfExtension`, not one per conversation, and gives it the process's one `pool`
 * (shared with the readers of other formats), so the workers that parse hostile files are at most
 * the pool's, whatever the mix. Given no pool the reader makes its own. Closing the reader closes
 * its pool, which terminates the workers still running: with a shared pool, the app closes it once.
 */
export function createPdfReader(params: { pool?: WorkerPool } = {}): PdfReader {
  return newPdfReader({ pool: params.pool });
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
