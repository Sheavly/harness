import { parseJson } from './json.utils.js';
import { invalidAttachment } from './invalid.utils.js';
import { MAX_NDJSON_LINE_CHARS, MAX_NDJSON_RECORDS } from './text-files.constants.js';

/** Checks one line and says whether it is a record (a blank line is not). */
function checkLine(params: { line: string; number: number }): boolean {
  const { line, number } = params;

  if (line.length > MAX_NDJSON_LINE_CHARS) {
    throw invalidAttachment({
      message: `Line ${String(number)} is longer than ${String(MAX_NDJSON_LINE_CHARS)} characters.`,
    });
  }

  if (line.trim() === '') return false;

  parseJson({ text: line, where: `Line ${String(number)}` });

  return true;
}

/**
 * How many records the text holds, each non-blank line being one JSON document. The text is walked
 * with `indexOf`, never split, so millions of short lines do not become an array first.
 *
 * @throws AttachmentError `invalid_attachment` naming the first bad line, or for none at all.
 */
export function countNdjsonRecords(text: string): number {
  let records = 0;
  let number = 1;
  let start = 0;

  while (start <= text.length) {
    const found = text.indexOf('\n', start);
    const end = found === -1 ? text.length : found;

    if (checkLine({ line: text.slice(start, end), number })) records += 1;

    if (records > MAX_NDJSON_RECORDS) {
      throw invalidAttachment({
        message: `The file holds more than ${String(MAX_NDJSON_RECORDS)} records.`,
      });
    }

    number += 1;
    start = end + 1;
  }

  if (records === 0) throw invalidAttachment({ message: 'The file holds no JSON records.' });

  return records;
}
