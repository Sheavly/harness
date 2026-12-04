import type {
  AttachmentInput,
  InlineAttachment,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import { INLINE_BASE64_CHUNK_BYTES } from './attachment-input.constants.js';

/** `bytes` as base64, built a chunk at a time so a large file never overflows the call stack. */
function toBase64(bytes: Uint8Array): string {
  let binary = '';

  for (let start = 0; start < bytes.byteLength; start += INLINE_BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(start, start + INLINE_BASE64_CHUNK_BYTES));
  }

  return btoa(binary);
}

/**
 * A file sent inside the prompt itself (`attachments` of `sendPrompt`): its bytes as base64. The
 * prompt route reads a body of at most 5 MB, so this is for small files; a larger one is uploaded
 * first (`client.upload('uploadAttachment', …)`) and named by `attachmentReference`.
 */
export function inlineAttachment(params: {
  bytes: Uint8Array;
  mediaType: string;
  name?: string;
}): InlineAttachment {
  const { bytes, mediaType, name } = params;

  return { mediaType, ...(name !== undefined && { name }), data: toBase64(bytes) };
}

/** A file already uploaded to the conversation, named in a prompt or a queued line by its reference. */
export function attachmentReference(stored: Pick<StoredAttachment, 'attachment'>): AttachmentInput {
  return { attachment: stored.attachment };
}
