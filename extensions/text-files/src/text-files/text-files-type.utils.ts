import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import type { AttachmentBytes, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { countLines, decodeChunks, decodeText, normalizeLineBreaks } from './decode.utils.js';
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
} from './text-files.constants.js';
import type { TextFileFacts } from './text-files.types.js';

/** What the media type adds to the facts every file has, read from the checked text. */
function factsOfKind(params: { text: string; mediaType: string }): TextFileFacts {
  const { text, mediaType } = params;

  if (mediaType === JSON_MEDIA_TYPE) return jsonFacts(text);

  if (mediaType === NDJSON_MEDIA_TYPE) {
    return { records: countNdjsonRecords(text), lines: countLines(text) };
  }

  if (Object.hasOwn(DELIMITERS_BY_MEDIA_TYPE, mediaType)) {
    const { delimiter, records, columns } = delimitedShape({ text, mediaType });

    return { delimiter: DELIMITER_NAMES[delimiter] ?? 'other', records, columns };
  }

  return { lines: countLines(text) };
}

function inspectTextFile(file: AttachmentBytes): TextFileFacts {
  const { text, encoding } = decodeText(file.bytes);

  return { encoding, characters: text.length, ...factsOfKind({ text, mediaType: file.mediaType }) };
}

/**
 * The text of the file for the model: UTF-8 decoded piece by piece, the signal checked and the
 * event loop yielded between pieces so a timer can fire. Prose has its line endings made `\n`;
 * data (JSON, NDJSON, CSV, TSV) keeps every byte of its text, because a changed number, key order
 * or quoted newline would be a changed file. The core caps, cleans and neutralizes what is
 * returned, so none of that is done here.
 */
async function textOfFile(file: AttachmentBytes & { signal: AbortSignal }): Promise<string> {
  const { bytes, mediaType, signal } = file;
  const pieces: string[] = [];

  for (const piece of decodeChunks(bytes)) {
    signal.throwIfAborted();
    pieces.push(piece);
    await yieldToEventLoop();
  }

  signal.throwIfAborted();

  const text = pieces.join('');

  return PROSE_MEDIA_TYPES.some((prose) => prose === mediaType) ? normalizeLineBreaks(text) : text;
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
