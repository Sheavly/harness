import type { InlineAttachment } from '@sheavly/protocol/attachment/attachment.types';

/** A real 1x1 PNG, base64. */
export const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export const pngFile: InlineAttachment = {
  mediaType: 'image/png',
  name: 'shot.png',
  data: PNG_BASE64,
};
