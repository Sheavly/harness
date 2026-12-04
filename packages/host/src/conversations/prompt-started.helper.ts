import type {
  AttachmentNotice,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import { attachmentNoticesOf } from './attachment-notices.helper.js';
import type { LiveConversation, QueueView } from './conversations.types.js';
import { publishQueueUpdate } from './queue-notices.helper.js';

/**
 * Says on the stream and the tree channel that the line `messageId` started, with the lines `left`
 * behind it, its files and, for an image the model it starts on will not see, the notices of it
 * (judged here, from the live provider, so a model switched while the line waited counts). Returns
 * the notices as the field the answer to a prompt that started at once carries: none when there
 * are none.
 */
export function announcePromptStarted(params: {
  live: LiveConversation;
  messageId: MessageId;
  text: string;
  attachments: readonly StoredAttachment[];
  left: () => QueueView;
}): { attachmentNotices?: AttachmentNotice[] } {
  const { live, messageId, text, attachments, left } = params;
  const notices = attachmentNoticesOf({ attachments, provider: live.harness.provider });
  const field = notices.length > 0 ? { attachmentNotices: notices } : {};

  publishQueueUpdate({
    live,
    update: {
      type: 'prompt_started',
      messageId,
      text,
      ...(attachments.length > 0 && { attachments: [...attachments] }),
      ...field,
      ...left(),
    },
  });

  return field;
}
