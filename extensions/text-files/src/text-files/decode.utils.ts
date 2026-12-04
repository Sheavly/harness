import { isUtf8 } from 'node:buffer';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { invalidAttachment } from './invalid.utils.js';
import {
  BYTE_CARRIAGE_RETURN,
  BYTE_DELETE,
  BYTE_LINE_FEED,
  BYTE_NUL,
  BYTE_SPACE,
  CARRIAGE_RETURN_PATTERN,
  DECODE_CHUNK_BYTES,
  TEXT_CONTROL_BITS,
  UTF16_BOMS,
  UTF8_BOM,
  UTF8_BOM_BYTES,
  UTF8_CONTINUATION_BITS,
  UTF8_CONTINUATION_MASK,
  UTF8_FOUR_BYTE_LEAD,
} from './text-files.constants.js';
import type { CheckedBytes } from './text-files.types.js';

function startsWith(params: { bytes: Uint8Array; prefix: readonly number[] }): boolean {
  const { bytes, prefix } = params;

  return prefix.every((byte, index) => bytes[index] === byte);
}

/** A UTF-16 file is refused by name, so the person knows to save it as UTF-8; encodings are never guessed. */
function refuseUtf16(bytes: Uint8Array): void {
  if (UTF16_BOMS.some((prefix) => startsWith({ bytes, prefix }))) {
    throw invalidAttachment({
      message:
        'The file is UTF-16 or UTF-32 text. Only UTF-8 is accepted: save it as UTF-8 and attach it again.',
    });
  }
}

function refuseControl(byte: number): never {
  if (byte === BYTE_NUL) {
    throw invalidAttachment({
      message: 'The file holds NUL bytes, so it is binary data or UTF-16, not UTF-8 text.',
    });
  }

  throw invalidAttachment({
    message: 'The file holds control characters that text never has, so it is binary data.',
  });
}

/**
 * Refuses a NUL, DEL or any C0 control but tab, line feed, form feed, carriage return and escape
 * (terminal logs carry it, and the core presentation replaces it), and returns how many UTF-16
 * code units the bytes decode to when they are valid UTF-8: one per character, two for a 4-byte
 * one. Every control character is one ASCII byte in UTF-8, so the bytes are read directly, in one
 * pass, with no string made. The C1 controls are left to the core presentation.
 */
function refuseBinary(bytes: Uint8Array): number {
  // Read once: a loop over 32 MiB must not look a constant up on the module on every byte.
  const space = BYTE_SPACE;
  const del = BYTE_DELETE;
  const textControls = TEXT_CONTROL_BITS;
  const continuationMask = UTF8_CONTINUATION_MASK;
  const continuationBits = UTF8_CONTINUATION_BITS;
  const fourByteLead = UTF8_FOUR_BYTE_LEAD;
  let units = 0;

  for (const byte of bytes) {
    if (byte < space ? ((textControls >>> byte) & 1) === 0 : byte === del) refuseControl(byte);

    if ((byte & continuationMask) !== continuationBits) units += 1;

    if (byte >= fourByteLead) units += 1;
  }

  return units;
}

/**
 * Checks the bytes as UTF-8 text without decoding them to a string: not UTF-16, valid UTF-8 (no
 * overlong form, no encoded surrogate), no binary control. Noncharacters such as U+FFFE are valid
 * and kept. `body` is the bytes after a byte order mark, and `characters` its length in UTF-16
 * code units, which is what a JavaScript string of the text would report.
 *
 * @throws AttachmentError `invalid_attachment` for UTF-16, an invalid sequence, a NUL or a binary control character.
 */
export function checkText(bytes: Uint8Array): CheckedBytes {
  refuseUtf16(bytes);

  if (!isUtf8(bytes)) throw invalidAttachment({ message: 'The file is not valid UTF-8 text.' });

  const bom = startsWith({ bytes, prefix: UTF8_BOM });
  const units = refuseBinary(bytes);

  // The byte order mark is one character that the text does not have.
  return {
    body: bom ? bytes.subarray(UTF8_BOM_BYTES) : bytes,
    encoding: bom ? 'utf-8-bom' : 'utf-8',
    characters: bom ? units - 1 : units,
  };
}

function decodeStep(params: { decoder: TextDecoder; bytes?: Uint8Array; stream: boolean }): string {
  const { decoder, bytes, stream } = params;

  try {
    return decoder.decode(bytes, { stream });
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError) throw caughtError;

    // A fatal TextDecoder throws a TypeError for bytes that are not UTF-8; nothing else is expected.
    throw invalidAttachment({ message: 'The file is not valid UTF-8 text.', cause: caughtError });
  }
}

/**
 * The text of the bytes in pieces of about `DECODE_CHUNK_BYTES`, so a caller can stop reading, and
 * check its signal, between them: a piece is only decoded when the generator is asked for it. A
 * UTF-8 byte order mark is dropped. The generator is synchronous on purpose: a caller that must
 * stay responsive yields to the event loop between pieces itself.
 *
 * @throws AttachmentError `invalid_attachment` for UTF-16, an invalid sequence, a NUL or a binary control character.
 */
export function* decodeChunks(bytes: Uint8Array): Generator<string, void, undefined> {
  refuseUtf16(bytes);

  // Streaming keeps a character that straddles two pieces whole.
  const decoder = new TextDecoder('utf-8', { fatal: true });

  for (let start = 0; start < bytes.length; start += DECODE_CHUNK_BYTES) {
    const piece = bytes.subarray(start, start + DECODE_CHUNK_BYTES);
    const chunk = decodeStep({ decoder, bytes: piece, stream: true });

    refuseBinary(piece);

    if (chunk !== '') yield chunk;
  }

  // The flush is where a file that ends in half a character fails.
  const rest = decodeStep({ decoder, stream: false });

  if (rest !== '') yield rest;
}

/**
 * One piece of prose with every line ending (CRLF, lone CR) made a line feed. `afterCarriageReturn`
 * says the piece before ended in a CR: a line feed that opens this piece is then the second half
 * of a CRLF split across the two, and is dropped.
 */
export function normalizePiece(params: { piece: string; afterCarriageReturn: boolean }): string {
  const { piece, afterCarriageReturn } = params;
  const body = afterCarriageReturn && piece.startsWith('\n') ? piece.slice(1) : piece;

  return body.replace(CARRIAGE_RETURN_PATTERN, '\n');
}

/**
 * How many lines the text has, counted on its bytes (a line break is one ASCII byte): a last line
 * with no ending counts, and empty text has none. A CR before an LF is half of a CRLF.
 */
export function countLines(bytes: Uint8Array): number {
  // Read once: a loop over 32 MiB must not look a constant up on the module on every byte.
  const lineFeed = BYTE_LINE_FEED;
  const carriageReturn = BYTE_CARRIAGE_RETURN;
  let breaks = 0;

  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];

    if (byte === lineFeed) breaks += 1;
    else if (byte === carriageReturn && bytes[index + 1] !== lineFeed) breaks += 1;
  }

  const last = bytes[bytes.length - 1];

  if (last === undefined) return 0;

  return last === lineFeed || last === carriageReturn ? breaks : breaks + 1;
}
