import { z } from 'zod';
import { messageIdSchema } from '../message/message.validator.js';
import {
  attachmentListSchema,
  attachmentNoticesSchema,
} from '../attachment/attachment.validator.js';
import { queuedAttachmentsSchema, queuedLinesSchema } from '../server/server.validator.js';
import { EMPTY_LINE } from './queue.constants.js';

/**
 * What the user typed: a prompt that starts at once may be longer than a queued line can be, and
 * one that picks only skills as parts may write as nothing. A follower must parse every one.
 */
const lineSchema = z.string();

/**
 * Whether every queued line has something to start: text, or files in `queuedAttachments`. A
 * prompt of only attachments queues with no text, and nothing else does.
 */
function everyLineHasContent(update: {
  queued: readonly string[];
  queuedAttachments?: readonly (readonly unknown[])[] | undefined;
}): boolean {
  return update.queued.every(
    (line, index) => line.length > 0 || (update.queuedAttachments?.[index]?.length ?? 0) > 0,
  );
}

/**
 * A line joined the queue, or a client replaced the lines. `dropped` holds the message ids of the
 * lines that left the queue because the client replaced them, neither started nor refused: it is
 * left out when none did. A line with attachments has its references in `queuedAttachments`, one
 * list per line in the order of `queued`; a queue with none leaves it out. Only references: the
 * files were stored when the line was queued.
 */
export const queueChangedSchema = z
  .object({
    type: z.literal('queue_changed'),
    queued: queuedLinesSchema,
    queuedAttachments: queuedAttachmentsSchema.exactOptional(),
    dropped: z.array(messageIdSchema).max(100).exactOptional(),
  })
  .refine(everyLineHasContent, EMPTY_LINE);

/**
 * `text` started as the conversation's next prompt: the entries of its run follow. `messageId` is
 * the id the line was accepted with, which the user message of that run has. `attachments` are the
 * references the line carried, which that message has too; `queued` and `queuedAttachments` are the
 * lines left behind it. `attachmentNotices` names those of them the model it starts on will not
 * see (an image to a model that takes none): it is judged when the line starts, so it is the one
 * answer for a queued line, and it is what every client following the conversation hears.
 */
export const promptStartedSchema = z
  .object({
    type: z.literal('prompt_started'),
    messageId: messageIdSchema,
    text: lineSchema,
    attachments: attachmentListSchema.exactOptional(),
    attachmentNotices: attachmentNoticesSchema.exactOptional(),
    queued: queuedLinesSchema,
    queuedAttachments: queuedAttachmentsSchema.exactOptional(),
  })
  .refine(everyLineHasContent, EMPTY_LINE);

/**
 * `text` left the queue without starting, for the reason `error` gives; the next line goes on.
 * `messageId` is the id the line was accepted with, the one it would have started with, and
 * `attachments` the references it carried (their files stay stored).
 */
export const promptRefusedSchema = z
  .object({
    type: z.literal('prompt_refused'),
    messageId: messageIdSchema,
    text: lineSchema,
    attachments: attachmentListSchema.exactOptional(),
    error: z.string(),
    queued: queuedLinesSchema,
    queuedAttachments: queuedAttachmentsSchema.exactOptional(),
  })
  .refine(everyLineHasContent, EMPTY_LINE);

/**
 * A change to the lines waiting in a conversation's queue, in order with its runs on the combined
 * stream. Each carries the whole queue after the change, so the newest one says what waits. A line
 * has its message id from the moment the conversation accepts it, so a follower finds what became
 * of it by id: it started (`prompt_started`), was refused (`prompt_refused`) or was replaced away
 * (`dropped`).
 */
export const queueUpdateSchema = z.discriminatedUnion('type', [
  queueChangedSchema,
  promptStartedSchema,
  promptRefusedSchema,
]);
