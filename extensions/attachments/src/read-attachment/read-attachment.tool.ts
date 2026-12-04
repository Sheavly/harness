import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { AttachmentReader } from '@sheavly/extension/run-services/run-services.types';
import {
  DEFAULT_READ_LENGTH,
  MAX_READ_LENGTH,
  MIN_READ_LENGTH,
} from './read-attachment.constants.js';
import { READ_ATTACHMENT_PROMPTS, readAttachmentAnswerPrompt } from './read-attachment.prompt.js';

/**
 * Reads a window of the text form of one file of this conversation, through the `attachments` run
 * service: the same fenced, neutralized text a message shows, from `offset`, with where to go on.
 * It never returns bytes. A reference that is not one of this conversation's is answered `not
 * found` whatever it is; an abort stops the read.
 */
export function createReadAttachmentTool(attachments: AttachmentReader) {
  return defineTool({
    name: 'read_attachment',
    description: READ_ATTACHMENT_PROMPTS.description,
    inputSchema: z.object({
      attachment: z.string().min(1).describe(READ_ATTACHMENT_PROMPTS.attachment),
      offset: z.number().int().min(0).optional().describe(READ_ATTACHMENT_PROMPTS.offset),
      length: z
        .number()
        .int()
        .min(MIN_READ_LENGTH)
        .max(MAX_READ_LENGTH)
        .optional()
        .describe(READ_ATTACHMENT_PROMPTS.length),
    }),
    execute: async ({ input, signal }) => {
      const { attachment, offset = 0, length = DEFAULT_READ_LENGTH } = input;
      const answer = await attachments.readText({ attachment, offset, length, signal });

      return readAttachmentAnswerPrompt(answer);
    },
  });
}
