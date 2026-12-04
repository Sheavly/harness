import type { AttachmentBytes, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { textThroughReader } from '@sheavly/worker-pool/worker-pool/text-read.helper';
import {
  PDF_ENCRYPTED_MESSAGE,
  PDF_MEDIA_TYPES,
  PDF_TYPE_NAME,
  PDF_UNREADABLE_MESSAGE,
} from './pdf.constants.js';
import { PDF_RETRY_LINE } from './pdf.prompt.js';
import type { PdfCacheableFailure, PdfReader } from './pdf.types.js';
import { inspectPdf } from './pdf-inspect.utils.js';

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
 * tried again, as the text. An abort ends the call with its reason.
 */
function pdfText(params: {
  file: AttachmentBytes & { signal: AbortSignal };
  reader: PdfReader;
}): Promise<string> {
  const { file, reader } = params;

  return textThroughReader({
    reader,
    bytes: file.bytes,
    signal: file.signal,
    retryLine: PDF_RETRY_LINE,
    failWith,
  });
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
