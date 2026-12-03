import type { LeftoverFile } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { ingestPromptAttachments } from './attachments.helper.js';
import type { LiveConversation } from './conversations.types.js';
import type { UploadedFile } from './upload.types.js';

/**
 * Refuses a media type no attachment type of the conversation takes (`unsupported_type`), so an
 * upload of the wrong kind is told so before its body is read. A conversation with no attachments
 * is left to `ingestPromptAttachments`, which refuses it as a prompt's files are.
 */
export function refuseUntakenType(params: { live: LiveConversation; mediaType: string }): void {
  params.live.attachments?.types.require(params.mediaType);
}

/**
 * Stores the bytes of one upload as `ingestPromptAttachments` stores a prompt's inline file, so the
 * type check, the facts read from the bytes and the quota are the same: the upload is the way in for
 * a file too large to send inline, never a way around a check.
 *
 * @throws AttachmentError as `ingestPromptAttachments` does.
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
  const { mediaType, name } = file;
  const [stored] = await ingestPromptAttachments({
    live,
    inputs: [
      {
        mediaType,
        ...(name !== undefined && { name }),
        data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
      },
    ],
    signal,
    ready,
    onLeftover,
  });

  if (!stored) {
    throw new AttachmentError({ reason: 'unavailable', message: 'The attachment was not kept.' });
  }

  return stored;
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
