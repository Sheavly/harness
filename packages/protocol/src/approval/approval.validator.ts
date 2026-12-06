import { z } from 'zod';
import { callIdSchema } from '../message/message.validator.js';
import { allowEntrySchema } from '../permission/permission.validator.js';
import { sessionIdSchema } from '../session/session.validator.js';

/**
 * An approval request's id, the one a UI answers with. Branded, so it can't be passed where a
 * session's, tool call's or task's id goes; it is still a plain string on the wire.
 */
export const approvalIdSchema = z.string().brand<'ApprovalId'>();

/** One argument that makes a command need approval, and why. */
export const approvalConcernSchema = z.object({ argument: z.string(), reason: z.string() });

/**
 * Who settled a skip when it was not the user: `hook`, an approval hook (so the model is not told
 * the user said it). Absent means the user, which is what every UI's answer is.
 */
const approvalSourceSchema = z.literal('hook');

/**
 * A UI's answer to an approval request, validated before it reaches the waiting tool: run it as
 * asked, skip it, skip it and steer the agent with a message (passed to the model in the tool
 * result), or grant its proposed prefixes for this session or permanently for the workspace.
 */
export const approvalResponseSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve') }),
  z.object({ decision: z.literal('allow_session') }),
  z.object({ decision: z.literal('always_allow') }),
  z.object({ decision: z.literal('skip'), source: approvalSourceSchema.exactOptional() }),
  z.object({
    decision: z.literal('skip_with_message'),
    message: z.string().trim().min(1),
    source: approvalSourceSchema.exactOptional(),
  }),
]);

/** What the user can answer. */
export const approvalOptionSchema = z.enum([
  'approve',
  'allow_session',
  'always_allow',
  'skip',
  'skip_with_message',
]);

/**
 * An answer to a request that offered only `options`: `approvalResponseSchema` that also rejects a
 * decision outside them, so a client or server can validate the answer against its own request.
 */
export function approvalResponseOfferedBy(
  options: readonly z.infer<typeof approvalOptionSchema>[],
) {
  return approvalResponseSchema.refine((response) => options.includes(response.decision), {
    message: `decision must be one of the offered options: ${options.join(', ')}`,
    path: ['decision'],
  });
}

/**
 * A tool is waiting for the user: "the agent wants to run this; approve it?". A UI renders it its
 * own way and answers with `ApprovalRegistry.respond`.
 */
export const approvalRequestSchema = z.object({
  /** Answer with this id. */
  id: approvalIdSchema,
  /** The tool call that is waiting (matches `tool_call_started`). */
  callId: callIdSchema,
  /** The session making the call, when a loop runs it. */
  sessionId: sessionIdSchema.exactOptional(),
  tool: z.string(),
  command: z.string(),
  concerns: z.array(approvalConcernSchema),
  options: z.array(approvalOptionSchema).readonly(),
  /**
   * What a session or permanent grant would keep: the command prefixes (`git log *`), so a UI
   * can say exactly what the user is agreeing to. Present when either grant is offered.
   */
  keeps: z.array(allowEntrySchema).readonly().exactOptional(),
});
