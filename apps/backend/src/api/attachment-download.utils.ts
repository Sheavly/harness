import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import {
  ATTACHMENT_DOWNLOAD_HEADERS,
  EXTENDED_VALUE_RESERVED,
  UNNAMED_DOWNLOAD_PREFIX,
  UNSAFE_FILE_NAME_CHARACTERS,
} from './attachment.constants.js';

/**
 * The `Content-Disposition` of a download: always `attachment`, so a browser saves the file and
 * never renders it, with the name as an RFC 8187 `filename*`. The name was checked when it was
 * stored (no controls, no path separators); quotes and line breaks are replaced anyway, so no
 * value of the record can end the header or start another, and a file with no name is called after
 * its reference.
 */
function contentDispositionOf(attachment: StoredAttachment): string {
  const name = attachment.name ?? `${UNNAMED_DOWNLOAD_PREFIX}${attachment.attachment}`;
  const safe = name.toWellFormed().replaceAll(UNSAFE_FILE_NAME_CHARACTERS, '_');
  const encoded = encodeURIComponent(safe).replaceAll(
    EXTENDED_VALUE_RESERVED,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  return `attachment; filename*=UTF-8''${encoded}`;
}

/**
 * Every header of a file's download. `Content-Type` is the media type stored for it, which the
 * attachment type checked against the bytes when it was uploaded, never anything the request said.
 */
export function downloadHeaders(attachment: StoredAttachment): Record<string, string> {
  return {
    'Content-Type': attachment.mediaType,
    'Content-Length': String(attachment.bytes),
    'Content-Disposition': contentDispositionOf(attachment),
    ...ATTACHMENT_DOWNLOAD_HEADERS,
  };
}
