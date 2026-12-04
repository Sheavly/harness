import type { AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { textThroughReader } from '@sheavly/worker-pool/worker-pool/text-read.helper';
import {
  SPREADSHEET_MEDIA_TYPES,
  SPREADSHEET_TYPE_NAME,
  SPREADSHEET_UNREADABLE_MESSAGE,
} from './spreadsheet.constants.js';
import { SPREADSHEET_RETRY_LINE } from './spreadsheet.prompt.js';
import type { SpreadsheetReader } from './spreadsheet.types.js';
import { inspectSpreadsheet } from './spreadsheet-inspect.utils.js';

/**
 * The failure of a text form: the file's own error with a fixed message. The core shows the model a
 * placeholder for the file, and nothing the file or the reader said (a path, a stack) reaches
 * anyone.
 */
function unreadable(): never {
  throw new AttachmentError({
    reason: 'invalid_attachment',
    message: SPREADSHEET_UNREADABLE_MESSAGE,
  });
}

/**
 * The attachment type for Excel workbooks, over the reader the extension holds. `inspect` reads the
 * zip directory and nothing more; `toText` is the isolated read through the shared reader (a
 * worker, a cache by the SHA-256 of the bytes, one read for callers of the same bytes): a workbook
 * the reader says is bad fails as `unreadable`, and a read that could not finish this time is a
 * fixed note that it will be tried again.
 */
export function spreadsheetType(params: { reader: SpreadsheetReader }): AttachmentType {
  const { reader } = params;

  return {
    name: SPREADSHEET_TYPE_NAME,
    mediaTypes: [...SPREADSHEET_MEDIA_TYPES],
    inspect: inspectSpreadsheet,
    toText: ({ bytes, signal }) =>
      textThroughReader({
        reader,
        bytes,
        signal,
        retryLine: SPREADSHEET_RETRY_LINE,
        failWith: unreadable,
      }),
  };
}
