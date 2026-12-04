import { AttachmentError } from '@sheavly/core/errors/attachment.errors';

/** The refusal of bytes that are not the file their media type says; `message` says what is wrong. */
export function invalidAttachment(params: { message: string; cause?: unknown }): AttachmentError {
  return new AttachmentError({ reason: 'invalid_attachment', ...params });
}
