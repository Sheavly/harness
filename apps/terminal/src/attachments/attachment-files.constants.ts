/** The most bytes one attached file may hold: it is sent inline, in a prompt body of at most 5 MB. */
export const MAX_ATTACHMENT_FILE_BYTES = 2 * 1024 * 1024;

/** The most bytes all the files of one prompt may hold together (base64 grows them by a third). */
export const MAX_ATTACHMENT_TOTAL_BYTES = 3 * 1024 * 1024;

/**
 * The media type of each file extension that may be attached without naming one: what the
 * workbook's prompts and the chat's `/attach` both go by. A guess from a name and nothing more: the
 * backend reads the bytes and refuses a file that is not what it says.
 */
export const MEDIA_TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.json': 'application/json',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
