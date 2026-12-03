import { isCoreMediaType, namedLine } from '@sheavly/core/attachment/attachment.utils';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import {
  ATTACHMENT_TEXT_ESTIMATE_CHARS,
  CHARS_PER_TOKEN,
  IMAGE_ATTACHMENT_TOKENS,
} from './summary.constants.js';

/**
 * What an attachment is estimated to cost the context, in tokens, without reading it: an image
 * counts a flat `IMAGE_ATTACHMENT_TOKENS` (at the high end of what providers bill); any other file
 * counts its named line and the text a type could give for it, at most its own size and
 * `ATTACHMENT_TEXT_ESTIMATE_CHARS`.
 *
 * It is an estimate from the fields the message holds, not a bound. Those fields are honest
 * because a message is only ever built by ingest, which takes `bytes` from the real size (a forged
 * small `bytes` would lower it). A non-image file the provider takes as it is counts by the capped
 * text rule too, and may be undercounted.
 */
export function attachmentTokens(attachment: StoredAttachment): number {
  if (isCoreMediaType(attachment.mediaType)) return IMAGE_ATTACHMENT_TOKENS;

  const text = Math.min(attachment.bytes, ATTACHMENT_TEXT_ESTIMATE_CHARS);

  return Math.ceil((namedLine(attachment).length + text) / CHARS_PER_TOKEN);
}
