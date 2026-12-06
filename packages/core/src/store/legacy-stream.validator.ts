// LEGACY, read only: the schema of a line of the old `stream.jsonl`, which a conversation stored
// before the channels still has on disk. Only what reads those files imports it (the migration,
// `readStoredLog`, the restore comparison, the terminal's replay of an old stream, and storage's
// legacy readers); it is deleted with the migration, and nothing new is written in this form.
import { z } from 'zod';
import {
  approvalIdSchema,
  approvalRequestSchema,
  approvalResponseSchema,
} from '@sheavly/protocol/approval/approval.validator';
import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import {
  promptRefusedSchema,
  promptStartedSchema,
  queueChangedSchema,
} from '@sheavly/protocol/queue/queue.validator';
import {
  inboxMessageSchema,
  sessionIdSchema,
  sessionInfoSchema,
} from '@sheavly/protocol/session/session.validator';
import { modelEffortSchema, modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { taskInfoSchema } from '@sheavly/protocol/task/task.validator';
import { timestampSchema } from '@sheavly/protocol/time/time.validator';

/** What a session registry told its listeners, as the old stream stored it. */
const legacySessionUpdateSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('session_started'), session: sessionInfoSchema }),
  z.object({ type: z.literal('session_status'), session: sessionInfoSchema }),
  z.object({
    type: z.literal('session_message'),
    session: sessionInfoSchema,
    message: inboxMessageSchema,
  }),
  z.object({ type: z.literal('session_idle'), session: sessionInfoSchema }),
  z.object({ type: z.literal('session_resumed'), session: sessionInfoSchema }),
  z.object({
    type: z.literal('session_model'),
    session: sessionInfoSchema,
    modelId: modelIdSchema,
    effort: modelEffortSchema.exactOptional(),
  }),
  z.object({ type: z.literal('session_ended'), session: sessionInfoSchema }),
  z.object({ type: z.literal('session_released'), session: sessionInfoSchema }),
]);

/** A background task starting or ending, as the old stream stored it. */
const legacyTaskUpdateSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('task_started'), task: taskInfoSchema }),
  z.object({ type: z.literal('task_ended'), task: taskInfoSchema }),
]);

/** What an approval registry told its subscribers, as the old stream stored it. */
const legacyApprovalUpdateSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('approval_requested'), request: approvalRequestSchema }),
  z.object({
    type: z.literal('approval_resolved'),
    id: approvalIdSchema,
    response: approvalResponseSchema,
  }),
  z.object({ type: z.literal('approval_cancelled'), id: approvalIdSchema }),
]);

/** A change to the queued lines, as the old stream stored it (the members are the channel's). */
const legacyQueueUpdateSchema = z.discriminatedUnion('type', [
  queueChangedSchema,
  promptStartedSchema,
  promptRefusedSchema,
]);

/**
 * One entry of an old session tree's combined stream: every session's loop events, session
 * updates, approvals and background tasks, and the queue, in one causal order. `seq` counts the
 * whole tree, `sessionId` names the session the entry is about and `at` is when it was added. An
 * `event` keeps its own session's `seq`; its `done` carries no `messages`.
 */
export const legacyStreamEntrySchema = z.intersection(
  z.object({
    seq: z.number().int().nonnegative(),
    sessionId: sessionIdSchema,
    /** The originating user message, not whichever prompt the parent is processing now. */
    messageId: messageIdSchema.exactOptional(),
    at: timestampSchema,
  }),
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('event'), event: entryEventSchema }),
    z.object({ kind: z.literal('update'), update: legacySessionUpdateSchema }),
    z.object({ kind: z.literal('approval'), update: legacyApprovalUpdateSchema }),
    z.object({ kind: z.literal('task'), update: legacyTaskUpdateSchema }),
    z.object({ kind: z.literal('queue'), update: legacyQueueUpdateSchema }),
  ]),
);
