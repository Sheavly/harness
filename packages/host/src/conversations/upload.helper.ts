import type { LeftoverFile } from '@sheavly/core/attachment/attachment.types';
import { imageFitOf } from '@sheavly/core/attachment/fit-image.helper';
import { ingestAttachmentBytes } from '@sheavly/core/attachment/ingest.helper';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { requireAttachments } from './attachments.helper.js';
import type { LiveConversation } from './conversations.types.js';
import type { UploadedFile } from './upload.types.js';

/**
 * Refuses an upload the conversation cannot take before its body is read: one to a conversation
 * that keeps no attachments (`bad_request`, as a prompt's files are refused), and a media type no
 * attachment type of the conversation takes (`unsupported_type`).
 *
 * @throws ConversationsError `bad_request`.
 * @throws AttachmentError `unsupported_type`.
 */
export function refuseUntakenType(params: { live: LiveConversation; mediaType: string }): void {
  requireAttachments(params.live).types.require(params.mediaType);
}

/**
 * Stores the bytes of one upload through the same checks as `ingestPromptAttachments` applies to a
 * prompt's inline file (the type for the media type, the facts read from the bytes, the quota), so
 * the upload is the way in for a file too large to send inline, never a way around a check. The
 * bytes are handed to the store as they are (`ingestAttachmentBytes`), with no base64 round trip.
 *
 * @throws ConversationsError `bad_request` when the conversation keeps no attachments.
 * @throws AttachmentError as `ingestAttachmentBytes` does.
 */
export async function ingestUploaded(params: {
  live: LiveConversation;
  file: UploadedFile;
  bytes: Uint8Array;
  signal: AbortSignal;
  ready: () => Promise<void>;
  onLeftover: (leftovers: readonly LeftoverFile[]) => void;
}): Promise<StoredAttachment> {
  const { live, file, bytes, signal, ready, onLeftover } = params;
  const { types, store, fitters } = requireAttachments(live);

  types.require(file.mediaType);
  await ready();

  return ingestAttachmentBytes({
    types,
    store,
    file: { bytes, mediaType: file.mediaType, name: file.name },
    // Read now, from the provider the next call goes to: a model switch changes the limit.
    fit: imageFitOf({ fitters, limits: live.harness.provider.nativeLimits }),
    signal,
    onLeftover,
  });
}

/**
 * The record and the bytes of attachment `ref` of live conversation `live`. A reference that is
 * malformed, unknown, deleted or another conversation's is one and the same answer (`not_found`,
 * one fixed message), so a caller cannot tell which of them it was.
 *
 * @throws AttachmentError `not_found`, or `unavailable` when storage fails.
 */
export async function readStoredAttachment(params: {
  live: LiveConversation;
  ref: string;
}): Promise<{ attachment: StoredAttachment; bytes: Uint8Array }> {
  const { live, ref } = params;
  const parsed = attachmentRefSchema.safeParse(ref);
  const absent = new AttachmentError({
    reason: 'not_found',
    message: 'No such attachment in this conversation.',
  });

  if (!parsed.success || !live.attachments) throw absent;

  try {
    return await live.attachments.store.read(parsed.data);
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError && caughtError.reason === 'not_found') throw absent;

    throw caughtError;
  }
}
