import { invalidAttachment } from './invalid.utils.js';
import {
  BYTE_CARRIAGE_RETURN,
  BYTE_LINE_FEED,
  BYTE_QUOTE,
  DELIMITER_DETECTION_BYTES,
  DELIMITERS_BY_MEDIA_TYPE,
} from './text-files.constants.js';
import type { DelimitedShape } from './text-files.types.js';

/** What a scan read: whole records, the fields counted so far, and whether a quote never closed. */
type DelimitedScan = { records: number; fields: number; inQuotes: boolean };

/** The index after the quote that closes the field opened before `from` (a doubled quote is data), or -1. */
function endOfQuoted(params: { bytes: Uint8Array; from: number }): number {
  const { bytes, from } = params;
  // Read once: a loop over 32 MiB must not look a constant up on the module on every byte.
  const quote = BYTE_QUOTE;
  let index = from;

  while (index < bytes.length) {
    if (bytes[index] !== quote) {
      index += 1;
    } else if (bytes[index + 1] === quote) {
      index += 2;
    } else {
      return index + 1;
    }
  }

  return -1;
}

/**
 * Reads `bytes` as delimited records in one pass over the bytes, with no string and no object made
 * per byte (every character the format cares about is one ASCII byte in UTF-8). It stops after
 * `maxRecords`. A record is a line with at least one byte in it, so a blank line is not one and a
 * line of only delimiters is. `fields` is never reset, so it counts the delimiters of everything
 * read: with `maxRecords` of 1 it is the first record's column count.
 */
function scan(params: { bytes: Uint8Array; delimiter: number; maxRecords: number }): DelimitedScan {
  const { bytes, delimiter, maxRecords } = params;
  // Read once: a loop over 32 MiB must not look a constant up on the module on every byte.
  const [quote, lineFeed, carriageReturn] = [BYTE_QUOTE, BYTE_LINE_FEED, BYTE_CARRIAGE_RETURN];
  let index = 0;
  let recordStart = 0;
  let records = 0;
  let fields = 1;
  let atFieldStart = true;

  while (index < bytes.length && records < maxRecords) {
    const byte = bytes[index];

    if (byte === quote && atFieldStart) {
      const after = endOfQuoted({ bytes, from: index + 1 });

      // A quote that never closes swallows the rest of the file into one field.
      if (after === -1) return { records, fields, inQuotes: true };

      atFieldStart = false;
      index = after;
    } else if (byte === lineFeed || byte === carriageReturn) {
      // A line break after at least one byte ends a record; one after none is a blank line.
      records += Number(index > recordStart);

      // CRLF is one break.
      index += 1 + Number(byte === carriageReturn && bytes[index + 1] === lineFeed);
      recordStart = index;
      atFieldStart = true;
    } else {
      atFieldStart = byte === delimiter;
      fields += Number(atFieldStart);
      index += 1;
    }
  }

  // A last record with no line break after it.
  if (records < maxRecords && index > recordStart) records += 1;

  return { records, fields, inQuotes: false };
}

const codeOf = (delimiter: string): number => delimiter.charCodeAt(0);

/**
 * The delimiter among `candidates` that gives the first record the most columns (the first wins a
 * tie), read from the first `DELIMITER_DETECTION_BYTES` only, so the cost does not grow with the file.
 */
function detectDelimiter(params: { bytes: Uint8Array; candidates: readonly string[] }): {
  delimiter: string;
  columns: number;
} {
  const { bytes, candidates } = params;
  const start = bytes.subarray(0, DELIMITER_DETECTION_BYTES);
  let best = { delimiter: candidates[0] ?? ',', columns: 0 };

  for (const delimiter of candidates) {
    const { fields } = scan({ bytes: start, delimiter: codeOf(delimiter), maxRecords: 1 });

    if (fields > best.columns) best = { delimiter, columns: fields };
  }

  return best;
}

/**
 * The shape of delimited text: the delimiter its media type allows that splits the header most,
 * then every record counted in one pass. Ragged rows are accepted (real files have them); a quote
 * that is never closed is not, since it would swallow the rest of the file into one field.
 *
 * @throws AttachmentError `invalid_attachment` for unbalanced quotes or no record at all.
 */
export function delimitedShape(params: { bytes: Uint8Array; mediaType: string }): DelimitedShape {
  const { bytes, mediaType } = params;
  const candidates = DELIMITERS_BY_MEDIA_TYPE[mediaType] ?? [','];
  const { delimiter, columns } = detectDelimiter({ bytes, candidates });
  const { records, inQuotes } = scan({
    bytes,
    delimiter: codeOf(delimiter),
    maxRecords: Infinity,
  });

  if (inQuotes) {
    throw invalidAttachment({
      message: 'A quoted field is never closed: the quotes are unbalanced.',
    });
  }

  if (records === 0) throw invalidAttachment({ message: 'The file holds no records.' });

  return { delimiter, records, columns };
}
