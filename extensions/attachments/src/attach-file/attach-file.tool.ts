import { z } from 'zod';
import { safeName } from '@sheavly/core/attachment/attachment.utils';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { AttachmentReader } from '@sheavly/extension/run-services/run-services.types';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import { attachmentNameSchema } from '@sheavly/protocol/attachment/attachment.validator';
import {
  ATTACH_FILE_PROMPTS,
  attachedPrompt,
  unsupportedFilePrompt,
} from './attach-file.prompt.js';
import type { FileImporter } from './attach-file.types.js';
import { extensionOf, mediaTypeOf } from './attach-file.utils.js';

/**
 * Brings one file from disk into the conversation: the app's `importFile` reads and confines it,
 * and the file goes back as an inline tool attachment, which the loop checks with the run's type
 * for its media type and stores. The media type is a guess from the extension, so a kind the run
 * does not take is refused before anything is read, and the bytes are never trusted for it.
 */
export function createAttachFileTool(params: {
  importFile: FileImporter;
  attachments: AttachmentReader;
}) {
  const { importFile, attachments } = params;

  return defineTool({
    name: 'attach_file',
    description: ATTACH_FILE_PROMPTS.description,
    inputSchema: z.object({
      path: z.string().min(1).describe(ATTACH_FILE_PROMPTS.path),
      name: attachmentNameSchema.optional().describe(ATTACH_FILE_PROMPTS.name),
    }),
    execute: async ({ input, signal }) => {
      const mediaType = mediaTypeOf(input.path);

      if (mediaType === undefined || !attachments.takes(mediaType)) {
        throw new ToolCallError({
          reason: 'invalid_input',
          message: unsupportedFilePrompt(safeName(extensionOf(input.path))),
        });
      }

      const file = await importFile({ path: input.path, maxBytes: MAX_ATTACHMENT_BYTES, signal });
      // The file's own name is the app's data and may not be one a message can hold: it is made
      // safe, and left out when nothing usable remains, rather than failing a file that is fine.
      const named = attachmentNameSchema.safeParse(safeName(input.name ?? file.name));
      const name = named.success ? named.data : undefined;

      return {
        content: attachedPrompt({
          name: name ?? 'unnamed',
          mediaType,
          bytes: file.bytes.byteLength,
        }),
        attachments: [
          {
            mediaType,
            ...(name !== undefined && { name }),
            // A view of the same memory: the base64 string is the only copy a file needs.
            data: Buffer.from(
              file.bytes.buffer,
              file.bytes.byteOffset,
              file.bytes.byteLength,
            ).toString('base64'),
          },
        ],
      };
    },
  });
}
