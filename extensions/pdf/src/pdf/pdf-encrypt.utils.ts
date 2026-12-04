import {
  PDF_ENCRYPT_KEY,
  PDF_ENCRYPT_WINDOW_BYTES,
  PDF_LINEARIZED_KEY,
  PDF_OBJECT_KEY,
  PDF_STARTXREF_KEY,
  PDF_STREAM_KEY,
  PDF_TRAILER_KEY,
  PDF_TRAILER_WINDOW_BYTES,
  PDF_XREF_STREAM_KEY,
} from './pdf.constants.js';

/** The last place `key` starts in `buffer` at or before `end`, or -1. */
function lastIndexOf(params: { buffer: Buffer; key: string; end?: number }): number {
  const { buffer, key, end = buffer.length } = params;

  return buffer.lastIndexOf(key, end, 'latin1');
}

/**
 * The dictionary the last `startxref` belongs to, within `PDF_TRAILER_WINDOW_BYTES` before it: the
 * text after the last `trailer` keyword (a classic cross-reference table), or the dictionary of
 * the cross-reference stream object (`/Type /XRef`, from its `obj` to its `stream`) when that comes
 * after the last `trailer`. `undefined` when neither is found.
 */
function lastTrailerRegion(tail: Buffer): Buffer | undefined {
  const startxrefAt = lastIndexOf({ buffer: tail, key: PDF_STARTXREF_KEY });

  if (startxrefAt < 0) return undefined;

  const window = tail.subarray(Math.max(0, startxrefAt - PDF_TRAILER_WINDOW_BYTES), startxrefAt);
  const trailerAt = lastIndexOf({ buffer: window, key: PDF_TRAILER_KEY });
  const xrefAt = lastIndexOf({ buffer: window, key: PDF_XREF_STREAM_KEY });

  if (xrefAt > trailerAt) {
    const objectAt = Math.max(0, lastIndexOf({ buffer: window, key: PDF_OBJECT_KEY, end: xrefAt }));
    const streamAt = window.indexOf(PDF_STREAM_KEY, xrefAt, 'latin1');

    return window.subarray(objectAt, streamAt < 0 ? window.length : streamAt);
  }

  return trailerAt < 0 ? undefined : window.subarray(trailerAt);
}

/**
 * The first-page trailer of a linearized file, which holds the `/Encrypt` that the last trailer of
 * such a file leaves out: from the first `trailer` in the head to the `startxref` after it.
 */
function firstTrailerRegion(head: Buffer): Buffer | undefined {
  if (!head.includes(PDF_LINEARIZED_KEY, 0, 'latin1')) return undefined;

  const trailerAt = head.indexOf(PDF_TRAILER_KEY, 0, 'latin1');

  if (trailerAt < 0) return undefined;

  const endAt = head.indexOf(PDF_STARTXREF_KEY, trailerAt, 'latin1');

  return head.subarray(trailerAt, endAt < 0 ? head.length : endAt);
}

/**
 * Whether the file's trailer names an `/Encrypt`: a cheap hint read from the bytes, never a
 * verdict. The key is looked for only inside a trailer dictionary (see `PDF_ENCRYPT_WINDOW_BYTES`),
 * so the same text inside a content stream, a string or an annotation does not refuse a normal PDF.
 * A file it misses (an unusual layout) fails in the worker, whose password error is the authority.
 */
export function looksEncrypted(buffer: Buffer): boolean {
  const head = buffer.subarray(0, PDF_ENCRYPT_WINDOW_BYTES);
  const tail = buffer.subarray(Math.max(0, buffer.length - PDF_ENCRYPT_WINDOW_BYTES));

  return [lastTrailerRegion(tail), firstTrailerRegion(head)].some(
    (region) => region?.includes(PDF_ENCRYPT_KEY, 0, 'latin1') === true,
  );
}
