import type { AttachmentBytes } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import {
  PDF_ENCRYPTED_MESSAGE,
  PDF_EOF_MARKER,
  PDF_EOF_WINDOW_BYTES,
  PDF_HEADER,
  PDF_HEADER_WINDOW_BYTES,
  PDF_LINEARIZED_KEY,
  PDF_NO_EOF_MESSAGE,
  PDF_NO_HEADER_MESSAGE,
  PDF_VERSION_PATTERN,
} from './pdf.constants.js';
import type { PdfFacts } from './pdf.types.js';
import { looksEncrypted } from './pdf-encrypt.utils.js';

function invalid(message: string): AttachmentError {
  return new AttachmentError({ reason: 'invalid_attachment', message });
}

function asBuffer(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** The version the header states (`1.7`), or `undefined` when what follows `%PDF-` is not one. */
function versionAfter(params: { head: Buffer; headerAt: number }): string | undefined {
  const { head, headerAt } = params;
  const start = headerAt + PDF_HEADER.length;
  const candidate = head.toString('latin1', start, start + 3);

  return PDF_VERSION_PATTERN.test(candidate) ? candidate : undefined;
}

/**
 * Checks a PDF by what its bytes show without parsing it: the `%PDF-` header near the start, a
 * `%%EOF` marker near the end, and no `/Encrypt` in a trailer. The facts are the version and
 * whether the file is linearized. It is synchronous, as the contract says, and reads at most a few
 * windows of the bytes. A file that passes can still fail to parse (a damaged cross-reference
 * table): its text form says so then.
 *
 * `/Encrypt` in a trailer also marks a file that only has an owner password, which some readers
 * open without asking for one: refusing it is the price of not parsing here. The check is a hint
 * (see `looksEncrypted`); the worker's password error is the authority.
 *
 * @throws AttachmentError `invalid_attachment`.
 */
export function inspectPdf(file: AttachmentBytes): PdfFacts {
  const buffer = asBuffer(file.bytes);
  const head = buffer.subarray(0, PDF_HEADER_WINDOW_BYTES);
  const headerAt = head.indexOf(PDF_HEADER, 0, 'latin1');

  if (headerAt < 0) throw invalid(PDF_NO_HEADER_MESSAGE);

  const tail = buffer.subarray(Math.max(0, buffer.length - PDF_EOF_WINDOW_BYTES));

  if (!tail.includes(PDF_EOF_MARKER, 0, 'latin1')) throw invalid(PDF_NO_EOF_MESSAGE);

  if (looksEncrypted(buffer)) throw invalid(PDF_ENCRYPTED_MESSAGE);

  const version = versionAfter({ head, headerAt });
  const linearized = head.includes(PDF_LINEARIZED_KEY, 0, 'latin1');

  return { ...(version !== undefined && { version }), ...(linearized && { linearized: 'yes' }) };
}
