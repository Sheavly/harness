import { z } from 'zod';
import { AttachmentFitters } from '@sheavly/core/attachment/attachment-fitters.service';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type {
  AttachmentStore,
  AttachmentType,
  RunAttachments,
} from '@sheavly/core/attachment/attachment.types';
import { imageAttachmentType } from '@sheavly/core/attachment/image-attachment.utils';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { InlineAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { PNG_BASE64 } from './attachments.constants.js';

export const csvFile = (text: string, name = 'sales.csv'): InlineAttachment => ({
  mediaType: 'text/csv',
  name,
  data: Buffer.from(text).toString('base64'),
});

/** A text type like an extension's: CSV that reads as itself. */
function csvType(): AttachmentType {
  return {
    name: 'fake.csv',
    mediaTypes: ['text/csv'],
    inspect: (file) => {
      if (file.bytes.includes(0)) {
        throw new AttachmentError({ reason: 'invalid_attachment', message: 'a NUL' });
      }

      return { lines: new TextDecoder().decode(file.bytes).split('\n').length };
    },
    toText: async (file) => new TextDecoder().decode(file.bytes),
  };
}

/** The types of a run that takes images and CSV, and a store of its own (or `store`). */
export function runAttachments(
  store: AttachmentStore = new MemoryAttachments(),
  fitters?: AttachmentFitters,
): RunAttachments {
  return {
    types: new AttachmentTypes([imageAttachmentType(), csvType()]),
    store,
    ...(fitters && { fitters }),
  };
}

/** Fitters holding one that cuts any PNG into `tiles` 1x1 PNGs, as an extension's would. */
export function tilingFitters(tiles: number): AttachmentFitters {
  const png = Buffer.from(PNG_BASE64, 'base64');

  return new AttachmentFitters([
    {
      name: 'fake.tiles',
      mediaTypes: ['image/png'],
      fit: ({ file }) =>
        Promise.resolve({
          files: Array.from({ length: tiles }, (_, index) => ({
            bytes: png,
            mediaType: 'image/png',
            name: `${file.name ?? 'image'}-${index + 1}.png`,
          })),
          account: `split into ${tiles} images`,
        }),
    },
  ]);
}

/** The call to `shoot` that `shootTurn` makes. */
export const shootCall = {
  id: callIdSchema.parse('s1'),
  name: 'shoot',
  input: { description: 'shooting' },
};

/** A tool that returns `files` beside its text, as a screenshot tool would. */
export const shoot = (files: readonly InlineAttachment[], content = 'shot taken') =>
  defineTool({
    name: 'shoot',
    description: 'Takes files',
    inputSchema: z.object({}),
    execute: async () => ({ content, attachments: files }),
  });
