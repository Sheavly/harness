import type { AttachmentBytes } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import {
  CONTENT_TYPES_PART,
  DAMAGED_MESSAGE,
  INSPECT_WORKBOOK_MAX_BYTES,
  NOT_A_WORKBOOK_MESSAGE,
  REFUSED_XML_MESSAGE,
  WORKBOOK_PART,
  ZIP_PROBLEM_MESSAGES,
} from './spreadsheet.constants.js';
import type { SpreadsheetFacts, ZipDirectory } from './spreadsheet.types.js';
import { readWorkbook } from './workbook-xml.utils.js';
import { readZipDirectory } from './zip-directory.utils.js';
import { inflateEntry } from './zip-entry.utils.js';

function invalid(message: string): AttachmentError {
  return new AttachmentError({ reason: 'invalid_attachment', message });
}

/**
 * How many sheets `xl/workbook.xml` lists, when it is small enough to inflate here
 * (`INSPECT_WORKBOOK_MAX_BYTES`, held to its declared size like every inflate); `undefined` for a
 * larger one, whose count is left to the text form. A part that is not what its directory says is
 * a damaged workbook.
 */
function sheetCount(params: { bytes: Uint8Array; directory: ZipDirectory }): number | undefined {
  const { bytes, directory } = params;
  const entry = directory.entries.find(({ name }) => name === WORKBOOK_PART);

  if (entry === undefined || entry.uncompressedSize > INSPECT_WORKBOOK_MAX_BYTES) return undefined;

  const data = inflateEntry({
    bytes: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    entry,
  });

  if (data === undefined) throw invalid(DAMAGED_MESSAGE);

  const workbook = readWorkbook({ data });

  // A DOCTYPE or a bound passed in the part that indexes the workbook: refused here, before storing.
  if (workbook === undefined) throw invalid(REFUSED_XML_MESSAGE);

  return workbook.sheets.length;
}

/**
 * Checks a workbook by its zip directory, without inflating more than a few KiB: the signature of
 * a zip, the end record and every entry (bounded: see `readZipDirectory`: counts, names, declared
 * sizes, ratios, encryption, zip64, overlapping parts), and the two parts a workbook has
 * (`[Content_Types].xml`, `xl/workbook.xml`) so a Word or PowerPoint file labelled `.xlsx` is
 * refused with a fixed message. The facts are the number of parts and, when `xl/workbook.xml` is
 * small, the number of sheets. Macros (`vbaProject.bin`) are never looked at: they are part of the
 * zip like any other part and nothing here reads or runs them. A file that passes can still fail to
 * read (a damaged sheet): its text form says so then. Synchronous, as the contract says.
 *
 * @throws AttachmentError `invalid_attachment`.
 */
export function inspectSpreadsheet(file: AttachmentBytes): SpreadsheetFacts {
  const read = readZipDirectory(file.bytes);

  if (!read.ok) throw invalid(ZIP_PROBLEM_MESSAGES[read.problem]);

  const names = new Set(read.directory.entries.map(({ name }) => name));

  if (!names.has(CONTENT_TYPES_PART) || !names.has(WORKBOOK_PART)) {
    throw invalid(NOT_A_WORKBOOK_MESSAGE);
  }

  const sheets = sheetCount({ bytes: file.bytes, directory: read.directory });

  return { entries: names.size, ...(sheets !== undefined && { sheets }) };
}
