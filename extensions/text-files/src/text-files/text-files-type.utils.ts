import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import type { AttachmentBytes, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { checkText, countLines, decodeChunks, normalizePiece } from './decode.utils.js';
import { delimitedShape } from './delimited.utils.js';
import { jsonFacts } from './json.utils.js';
import { countNdjsonRecords } from './ndjson.utils.js';
import {
  DELIMITER_NAMES,
  DELIMITERS_BY_MEDIA_TYPE,
  JSON_MEDIA_TYPE,
  NDJSON_MEDIA_TYPE,
  PROSE_MEDIA_TYPES,
  TEXT_FILES_TYPE_NAME,
  TEXT_FORM_MAX_CHARS,
} from './text-files.constants.js';
import type { TextFileFacts } from './text-files.types.js';

/** What the media type adds to the facts every file has, read from the checked bytes after a byte order mark. */
function factsOfKind(params: { body: Uint8Array; mediaType: string }): TextFileFacts {
  const { body, mediaType } = params;

  if (mediaType === JSON_MEDIA_TYPE) return jsonFacts(body);

  if (mediaType === NDJSON_MEDIA_TYPE) {
    return { records: countNdjsonRecords(body), lines: countLines(body) };
  }

  if (Object.hasOwn(DELIMITERS_BY_MEDIA_TYPE, mediaType)) {
    const { delimiter, records, columns } = delimitedShape({ bytes: body, mediaType });

    return { delimiter: DELIMITER_NAMES[delimiter] ?? 'other', records, columns };
  }

  return { lines: countLines(body) };
}

/**
 * Checks the bytes and keeps the facts, in a few linear passes over the bytes and with no copy of
 * them as a string. It is synchronous, as the contract says: it cannot yield to the event loop.
 */
function inspectTextFile(file: AttachmentBytes): TextFileFacts {
  const { body, encoding, characters } = checkText(file.bytes);

  return { encoding, characters, ...factsOfKind({ body, mediaType: file.mediaType }) };
}

/**
 * The text of the file for the model, at most `TEXT_FORM_MAX_CHARS + 1` characters: the core keeps
 * the first `TEXT_FORM_MAX_CHARS` and cuts the rest, so a longer file is neither decoded nor
 * copied past that, and the one extra character is what tells the core it was cut. UTF-8 is
 * decoded piece by piece, the signal checked and the event loop yielded between pieces so a timer
 * can fire. Prose has its line endings made `\n`, piece by piece (a CRLF split between two pieces
 * stays one break); data (JSON, NDJSON, CSV, TSV) keeps every byte of its text, because a changed
 * number, key order or quoted newline would be a changed file.
 */
async function textOfFile(file: AttachmentBytes & { signal: AbortSignal }): Promise<string> {
  const { bytes, mediaType, signal } = file;
  const prose = PROSE_MEDIA_TYPES.some((each) => each === mediaType);
  const pieces: string[] = [];
  let length = 0;
  let afterCarriageReturn = false;

  for (const raw of decodeChunks(bytes)) {
    signal.throwIfAborted();

    const piece = prose ? normalizePiece({ piece: raw, afterCarriageReturn }) : raw;

    afterCarriageReturn = raw.endsWith('\r');
    pieces.push(piece);
    length += piece.length;

    if (length > TEXT_FORM_MAX_CHARS) break;

    await yieldToEventLoop();
  }

  signal.throwIfAborted();

  return pieces.join('').slice(0, TEXT_FORM_MAX_CHARS + 1);
}

/** Every media type the type takes, each once. */
function textFileMediaTypes(): string[] {
  return [
    ...PROSE_MEDIA_TYPES,
    ...Object.keys(DELIMITERS_BY_MEDIA_TYPE),
    JSON_MEDIA_TYPE,
    NDJSON_MEDIA_TYPE,
  ];
}

/** The attachment type for text and data files, with no state: one value serves every run. */
export function textFilesType(): AttachmentType {
  return {
    name: TEXT_FILES_TYPE_NAME,
    mediaTypes: textFileMediaTypes(),
    inspect: inspectTextFile,
    toText: textOfFile,
  };
}
