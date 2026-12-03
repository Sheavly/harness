import { invalidAttachment } from './invalid.utils.js';
import { jsonRefusal } from './json.utils.js';
import { createJsonScanner } from './json-scan.utils.js';
import {
  BYTE_CARRIAGE_RETURN,
  BYTE_LINE_FEED,
  BYTE_SPACE,
  BYTE_TAB,
  MAX_NDJSON_LINE_BYTES,
  MAX_NDJSON_RECORDS,
} from './text-files.constants.js';
import type { JsonScanner } from './text-files.types.js';

/** Refuses the line `[start, end)` when it is too long or is not exactly one JSON document. */
function checkLine(params: {
  scanner: JsonScanner;
  bytes: Uint8Array;
  start: number;
  end: number;
  number: number;
}): void {
  const { scanner, bytes, start, end, number } = params;

  if (end - start > MAX_NDJSON_LINE_BYTES) {
    throw invalidAttachment({
      message: `Line ${String(number)} is longer than ${String(MAX_NDJSON_LINE_BYTES)} bytes.`,
    });
  }

  const refusal = jsonRefusal({
    scan: scanner.scan({ bytes, start, end }),
    where: `Line ${String(number)}`,
  });

  if (refusal) throw refusal;
}

/**
 * How many records the bytes hold, each non-blank line being one JSON document. A line is blank
 * when it holds only the whitespace JSON allows (space, tab, CR): a line of any other Unicode space
 * (U+00A0, U+FEFF) is not blank and not JSON. Lines are found by index and each is scanned in
 * place, so millions of short lines make neither a string nor an array, and a blank one costs a
 * few byte reads.
 *
 * @throws AttachmentError `invalid_attachment` naming the first bad line, or for none at all.
 */
export function countNdjsonRecords(bytes: Uint8Array): number {
  const scanner = createJsonScanner();
  // Read once: a file of 32 million blank lines must not look a constant up on the module per byte.
  const [space, tab, carriageReturn, lineFeed] = [
    BYTE_SPACE,
    BYTE_TAB,
    BYTE_CARRIAGE_RETURN,
    BYTE_LINE_FEED,
  ];
  let records = 0;
  let number = 1;
  let index = 0;

  while (index < bytes.length) {
    let start = index;

    // The first byte that is not a space, tab or CR: the line feed or the end for a blank line.
    while (bytes[start] === space || bytes[start] === tab || bytes[start] === carriageReturn) {
      start += 1;
    }

    if (start >= bytes.length || bytes[start] === lineFeed) {
      index = start + 1;
      number += 1;
      continue;
    }

    const found = bytes.indexOf(lineFeed, start);
    const end = found === -1 ? bytes.length : found;

    checkLine({ scanner, bytes, start: index, end, number });

    records += 1;

    if (records > MAX_NDJSON_RECORDS) {
      throw invalidAttachment({
        message: `The file holds more than ${String(MAX_NDJSON_RECORDS)} records.`,
      });
    }

    number += 1;
    index = end + 1;
  }

  if (records === 0) throw invalidAttachment({ message: 'The file holds no JSON records.' });

  return records;
}
