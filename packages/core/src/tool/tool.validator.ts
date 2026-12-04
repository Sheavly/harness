import { z } from 'zod';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS,
} from '@sheavly/protocol/attachment/attachment.constants';
import { inlineAttachmentSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { ToolCall } from '@sheavly/protocol/message/message.types';
import { CALL_DESCRIPTION_GUIDANCE } from './tool.prompt.js';

// The call description: added by the harness to every tool's input schema, filled in by the model.

/**
 * Every tool call carries a short, plain-language `description` written by the model
 * ("reading index.ts"), so a UI can show intent instead of just the tool name.
 * Tools never see it: it is added to the schema here and stripped before `execute`.
 */
const callDescription = z.string().min(1).max(120).describe(CALL_DESCRIPTION_GUIDANCE);

/**
 * The files a tool may return: inline, as many as one message may carry, and no more base64 text
 * in all than a message may hold, since the result is in memory before the store sees it.
 */
export const toolAttachmentsSchema = z
  .array(z.unknown())
  .max(MAX_ATTACHMENTS_PER_MESSAGE)
  // The total is measured on the raw items, before any is parsed: parsing checks the base64 of
  // each, which costs as much as the data is long.
  .refine(
    (files) =>
      files.reduce<number>((sum, file) => sum + dataLength(file), 0) <=
      MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS,
    { message: 'the files of one result hold too much data in all' },
  )
  .pipe(z.array(inlineAttachmentSchema));

/** The length of an item's `data` when it is text, and 0 for anything else (parsing refuses it). */
function dataLength(file: unknown): number {
  if (typeof file !== 'object' || file === null || !('data' in file)) return 0;

  return typeof file.data === 'string' ? file.data.length : 0;
}

/** A tool's input schema with the call description in front, so the model states intent first. */
export function withDescription(schema: z.ZodObject) {
  return z.object({ description: callDescription }).extend(schema.shape);
}

/** The description for a call, falling back to the tool name if the model omitted it. */
export function describeCall(call: ToolCall): string {
  const parsed = z.object({ description: z.string().min(1) }).safeParse(call.input);

  return parsed.success ? parsed.data.description : call.name;
}
