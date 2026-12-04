import { subtle } from 'node:crypto';
import type { AttachmentBytes, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import {
  PDF_ENCRYPTED_MESSAGE,
  PDF_MAX_IMAGE_PIXELS,
  PDF_MAX_PAGES,
  PDF_MEDIA_TYPES,
  PDF_TEXT_MAX_CHARS,
  PDF_TYPE_NAME,
  PDF_UNREADABLE_MESSAGE,
} from './pdf.constants.js';
import type { PdfOutcome, PdfWorkerLimits } from './pdf.types.js';
import { inspectPdf } from './pdf-inspect.utils.js';
import { renderPdfText } from './pdf-text.utils.js';
import type { PdfTextCache } from './pdf-cache.service.js';
import type { PdfWorkerPool } from './pdf-pool.service.js';

/** The caps a parse is held to: pages, characters (one past the core's cap) and image pixels. */
export function pdfWorkerLimits(): PdfWorkerLimits {
  return {
    maxPages: PDF_MAX_PAGES,
    maxChars: PDF_TEXT_MAX_CHARS + 1,
    maxImagePixels: PDF_MAX_IMAGE_PIXELS,
  };
}

/** The SHA-256 of the bytes, hex: the cache key, computed off the event loop's thread. */
async function digestOf(bytes: Uint8Array): Promise<string> {
  const { buffer, byteOffset, byteLength } = bytes;
  // A view of the same memory; a shared buffer (never the core's) is copied, as `digest` needs.
  const view =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer, byteOffset, byteLength)
      : Uint8Array.from(bytes);
  const digest = await subtle.digest('SHA-256', view);

  return Buffer.from(digest).toString('hex');
}

/** What the pool's answer means for the text form: the text, or why there is none. */
function outcomeOf(params: { output: Awaited<ReturnType<PdfWorkerPool['run']>> }): PdfOutcome {
  const { output } = params;

  if (output.status === 'ok') {
    return { text: renderPdfText({ totalPages: output.totalPages, pages: output.pages }) };
  }

  return { failure: output.status === 'encrypted' ? 'encrypted' : 'unreadable' };
}

/**
 * Throws the failure of a text form as an `AttachmentError` with a fixed message: the core shows
 * the model a placeholder for the file, and nothing the library said (a path, a stack) reaches
 * anyone.
 */
function failWith(failure: 'encrypted' | 'unreadable'): never {
  throw new AttachmentError({
    reason: 'invalid_attachment',
    message: failure === 'encrypted' ? PDF_ENCRYPTED_MESSAGE : PDF_UNREADABLE_MESSAGE,
  });
}

/**
 * The text of a PDF. The parse runs in a pool worker; its answer, a failure too, is kept by the
 * SHA-256 of the bytes. An abort or a full queue is not kept, since it says nothing about the file.
 */
async function pdfText(params: {
  file: AttachmentBytes & { signal: AbortSignal };
  pool: PdfWorkerPool;
  cache: PdfTextCache;
}): Promise<string> {
  const { file, pool, cache } = params;
  const { bytes, signal } = file;
  const key = await digestOf(bytes);

  signal.throwIfAborted();

  const kept = cache.get(key);
  const outcome = kept ?? outcomeOf({ output: await pool.run({ bytes, signal }) });

  if (!kept) cache.set({ key, outcome });

  if ('failure' in outcome) failWith(outcome.failure);

  return outcome.text;
}

/**
 * The attachment type for PDF files, over the pool and cache the extension owns. `inspect` reads
 * the bytes' markers and nothing more; `toText` is the isolated extraction.
 */
export function pdfType(params: { pool: PdfWorkerPool; cache: PdfTextCache }): AttachmentType {
  const { pool, cache } = params;

  return {
    name: PDF_TYPE_NAME,
    mediaTypes: [...PDF_MEDIA_TYPES],
    inspect: inspectPdf,
    toText: (file) => pdfText({ file, pool, cache }),
  };
}
