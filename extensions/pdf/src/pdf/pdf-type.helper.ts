import { subtle } from 'node:crypto';
import type { AttachmentBytes, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import {
  PDF_ENCRYPTED_MESSAGE,
  PDF_MEDIA_TYPES,
  PDF_TYPE_NAME,
  PDF_UNREADABLE_MESSAGE,
} from './pdf.constants.js';
import { PDF_RETRY_LINE } from './pdf.prompt.js';
import type { PdfCacheableFailure } from './pdf.types.js';
import { inspectPdf } from './pdf-inspect.utils.js';
import type { PdfReader } from './pdf-reader.service.js';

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

/**
 * Throws the failure of a text form as an `AttachmentError` with a fixed message: the core shows
 * the model a placeholder for the file, and nothing the library said (a path, a stack) reaches
 * anyone.
 */
function failWith(failure: PdfCacheableFailure): never {
  throw new AttachmentError({
    reason: 'invalid_attachment',
    message: failure === 'encrypted' ? PDF_ENCRYPTED_MESSAGE : PDF_UNREADABLE_MESSAGE,
  });
}

/**
 * The text of a PDF, read by the shared reader (a worker, a cache by the SHA-256 of the bytes, one
 * parse for callers of the same bytes). A file the parser says is bad fails as the file's own
 * error. What is not about the file (busy, out of time or memory) is a fixed note that it will be
 * tried again, as the text: the core shows an error as a name only, and the model should know
 * the file is there. An abort ends the call with its reason.
 */
async function pdfText(params: {
  file: AttachmentBytes & { signal: AbortSignal };
  reader: PdfReader;
}): Promise<string> {
  const { file, reader } = params;
  const { bytes, signal } = file;
  const key = await digestOf(bytes);
  const read = await reader.read({ key, bytes, signal });

  if ('retry' in read) return PDF_RETRY_LINE;

  if ('failure' in read) failWith(read.failure);

  return read.text;
}

/**
 * The attachment type for PDF files, over the reader the extension holds. `inspect` reads the
 * bytes' markers and nothing more; `toText` is the isolated extraction.
 */
export function pdfType(params: { reader: PdfReader }): AttachmentType {
  const { reader } = params;

  return {
    name: PDF_TYPE_NAME,
    mediaTypes: [...PDF_MEDIA_TYPES],
    inspect: inspectPdf,
    toText: (file) => pdfText({ file, reader }),
  };
}
