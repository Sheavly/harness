import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { invalidAttachment } from './invalid.utils.js';
import {
  BINARY_CONTROL_PATTERN,
  DECODE_CHUNK_BYTES,
  ESCAPE_CHARACTER,
  LINE_BREAK_PATTERN,
  UTF16_BOMS,
  UTF8_BOM,
} from './text-files.constants.js';
import type { DecodedText } from './text-files.types.js';

function startsWith(params: { bytes: Uint8Array; prefix: readonly number[] }): boolean {
  const { bytes, prefix } = params;

  return prefix.every((byte, index) => bytes[index] === byte);
}

/** Whether the bytes start with a UTF-8 byte order mark. */
function hasUtf8Bom(bytes: Uint8Array): boolean {
  return startsWith({ bytes, prefix: UTF8_BOM });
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

/** Refuses a chunk that holds a NUL or another control character text never has. */
function refuseBinary(chunk: string): void {
  if (chunk.includes('\u0000')) {
    throw invalidAttachment({
      message: 'The file holds NUL bytes, so it is binary data or UTF-16, not UTF-8 text.',
    });
  }

  if (BINARY_CONTROL_PATTERN.test(chunk.replaceAll(ESCAPE_CHARACTER, ''))) {
    throw invalidAttachment({
      message: 'The file holds control characters that text never has, so it is binary data.',
    });
  }
}

function decodeStep(params: { decoder: TextDecoder; bytes?: Uint8Array; stream: boolean }): string {
  const { decoder, bytes, stream } = params;

  try {
    const chunk = decoder.decode(bytes, { stream });

    refuseBinary(chunk);

    return chunk;
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError) throw caughtError;

    // A fatal TextDecoder throws a TypeError for bytes that are not UTF-8; nothing else is expected.
    throw invalidAttachment({ message: 'The file is not valid UTF-8 text.', cause: caughtError });
  }
}

/**
 * The text of the bytes in pieces of about `DECODE_CHUNK_BYTES`, so a caller can check its signal
 * between them. A UTF-8 byte order mark is dropped. The generator is synchronous on purpose: a
 * caller that must stay responsive yields to the event loop between pieces itself.
 *
 * @throws AttachmentError `invalid_attachment` for UTF-16, an invalid sequence, a NUL or a binary control character.
 */
export function* decodeChunks(bytes: Uint8Array): Generator<string, void, undefined> {
  refuseUtf16(bytes);

  // Streaming keeps a character that straddles two pieces whole.
  const decoder = new TextDecoder('utf-8', { fatal: true });

  for (let start = 0; start < bytes.length; start += DECODE_CHUNK_BYTES) {
    const chunk = decodeStep({
      decoder,
      bytes: bytes.subarray(start, start + DECODE_CHUNK_BYTES),
      stream: true,
    });

    if (chunk !== '') yield chunk;
  }

  // The flush is where a file that ends in half a character fails.
  const rest = decodeStep({ decoder, stream: false });

  if (rest !== '') yield rest;
}

/** The whole text of the bytes, checked as `decodeChunks` does. */
export function decodeText(bytes: Uint8Array): DecodedText {
  const chunks = [...decodeChunks(bytes)];

  return { text: chunks.join(''), encoding: hasUtf8Bom(bytes) ? 'utf-8-bom' : 'utf-8' };
}

/** The text with every line ending (CRLF, lone CR, LF) as a line feed. */
export function normalizeLineBreaks(text: string): string {
  return text.replaceAll(LINE_BREAK_PATTERN, '\n');
}

/** How many lines the text has: a last line with no ending counts, and empty text has none. */
export function countLines(text: string): number {
  if (text === '') return 0;

  // `indexOf` jumps from break to break at native speed, and unlike `match` builds no array of them.
  let breaks = 0;

  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) breaks += 1;

  // A CR before an LF is half of a CRLF, already counted by its LF.
  for (let at = text.indexOf('\r'); at !== -1; at = text.indexOf('\r', at + 1)) {
    if (text[at + 1] !== '\n') breaks += 1;
  }

  return text.endsWith('\n') || text.endsWith('\r') ? breaks : breaks + 1;
}
