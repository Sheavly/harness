import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { AttachmentInput } from '@sheavly/protocol/attachment/attachment.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { freshRefsOf } from './attachments.utils.js';
import type { LiveConversation, QueueView } from './conversations.types.js';
import type { PromptFiles } from './prompt-files.service.js';
import type { PromptQueue } from './prompt-queue.service.js';

/**
 * Stores the files of a line that must wait and puts it in `queue`, so the queue holds references
 * and a file the type or the quota refuses fails the sender here, while they are there to hear it.
 * A line that cannot wait is refused before its files are stored. A file the line names that
 * another line stored ends that line's ownership as it is looked up (`referenced`), so removing
 * the other line meanwhile cannot delete it.
 *
 * @throws ConversationsError `cannot_queue`, or `not_found` when the conversation closed while the
 * files were stored; the files this line stored are deleted then, unless a queued line names them.
 */
export async function queueLineWithFiles(params: {
  id: ConversationId;
  live: LiveConversation;
  queue: PromptQueue;
  files: PromptFiles;
  text: string;
  attachments: readonly AttachmentInput[] | undefined;
  signal: AbortSignal | undefined;
}): Promise<{ queue: QueueView; messageId: MessageId }> {
  const { id, live, queue, files, text, attachments: inputs, signal } = params;

  queue.refuseIfFull({ text, attachments: inputs?.length ?? 0 });

  const attachments = await files.store({
    id,
    live,
    inputs,
    signal,
    referenced: (refs) => queue.release(refs),
  });
  const fresh = freshRefsOf({ inputs, stored: attachments });

  try {
    return await queue.add({ text, attachments }, fresh);
  } catch (caughtError) {
    // The conversation closed, or the queue filled, while the files were stored: take them back.
    await queue.discardUnqueued(fresh);
    throw caughtError;
  }
}
