import { AttachmentError } from '../errors/attachment.errors.js';
import type { AttachmentType } from '../attachment/attachment.types.js';

/**
 * A text attachment type for tests of the code around the registry: CSV and plain text, valid when
 * the bytes are UTF-8 with no NUL, kept as a line count, read as the text itself. It stands in for
 * what an extension contributes.
 */
export function textAttachmentType(): AttachmentType {
  const decode = (bytes: Uint8Array): string => {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (caughtError) {
      // A fatal TextDecoder throws a TypeError for bytes that are not UTF-8; nothing else is expected.
      if (!(caughtError instanceof TypeError)) throw caughtError;

      throw new AttachmentError({
        reason: 'invalid_attachment',
        message: 'The data is not UTF-8 text.',
        cause: caughtError,
      });
    }
  };

  return {
    name: 'fake.text',
    mediaTypes: ['text/csv', 'text/plain'],
    inspect: (file) => {
      const text = decode(file.bytes);

      if (text.includes('\u0000')) {
        throw new AttachmentError({ reason: 'invalid_attachment', message: 'Text holds a NUL.' });
      }

      return { lines: text.split('\n').length };
    },
    toText: async (file) => decode(file.bytes),
  };
}
