import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import {
  ATTACHMENT_DOWNLOAD_HEADERS,
  EXTENDED_VALUE_RESERVED,
  FALLBACK_UNSAFE_CHARACTERS,
  UNNAMED_DOWNLOAD_PREFIX,
  UNSAFE_FILE_NAME_CHARACTERS,
} from './attachment.constants.js';

/**
 * The `Content-Disposition` of a download: always `attachment`, so a browser saves the file and
 * never renders it, with the name as an RFC 8187 `filename*` (the UTF-8 source of truth, every
 * character outside the unreserved ones percent-encoded, `'()*` included) and, for a client that
 * reads only `filename`, a plain ASCII fallback in quotes with everything else replaced. The name
 * was checked when it was stored (no controls, no path separators); quotes, backslashes and line
 * breaks are replaced anyway, so no value of the record can end the header or start another, and a
 * file with no name is called after its reference.
 */
function contentDispositionOf(attachment: StoredAttachment): string {
  const name = attachment.name ?? `${UNNAMED_DOWNLOAD_PREFIX}${attachment.attachment}`;
  const safe = name.toWellFormed().replaceAll(UNSAFE_FILE_NAME_CHARACTERS, '_');
  const encoded = encodeURIComponent(safe).replaceAll(
    EXTENDED_VALUE_RESERVED,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const fallback = safe.replaceAll(FALLBACK_UNSAFE_CHARACTERS, '_');

  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Every header of a file's download. `Content-Type` is the media type stored for it, which the
 * attachment type checked against the bytes when it was uploaded, never anything the request said.
 * `Content-Length` is the size of the bytes in hand, and a record whose size says another is a
 * store that answered wrongly: the fixed unavailable answer, never a response that is not the
 * length it claims.
 *
 * @throws AttachmentError `unavailable` when the record's size is not the bytes'.
 */
export function downloadHeaders(params: {
  attachment: StoredAttachment;
  bytes: Uint8Array;
}): Record<string, string> {
  const { attachment, bytes } = params;

  if (attachment.bytes !== bytes.byteLength) {
    throw new AttachmentError({
      reason: 'unavailable',
      message: 'The store answered with bytes that are not the size it recorded.',
    });
  }

  return {
    'Content-Type': attachment.mediaType,
    'Content-Length': String(bytes.byteLength),
    'Content-Disposition': contentDispositionOf(attachment),
    ...ATTACHMENT_DOWNLOAD_HEADERS,
  };
}
