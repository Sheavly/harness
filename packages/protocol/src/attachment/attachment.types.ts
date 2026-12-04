import type { z } from 'zod';
import type {
  attachmentFactsSchema,
  attachmentInputSchema,
  attachmentNoticeSchema,
  attachmentRefSchema,
  inlineAttachmentSchema,
  storedAttachmentSchema,
} from './attachment.validator.js';

export type AttachmentRef = z.infer<typeof attachmentRefSchema>;

/** The facts an attachment's type kept from its bytes: short text or numbers, by name. */
export type AttachmentFacts = z.infer<typeof attachmentFactsSchema>;

/** An attachment as a message keeps it: a reference and what is known about the bytes. */
export type StoredAttachment = z.infer<typeof storedAttachmentSchema>;

/** A prompt's attachment the model will not see as it is (`attachmentNoticeSchema`). */
export type AttachmentNotice = z.infer<typeof attachmentNoticeSchema>;

/** A file with its base64 bytes, on its way into the store. */
export type InlineAttachment = z.infer<typeof inlineAttachmentSchema>;

/** An attachment a caller hands over: its bytes, or the reference of one it uploaded. */
export type AttachmentInput = z.infer<typeof attachmentInputSchema>;

/** What the text that stands in for an attachment says about it. */
export type AttachmentLabel = Pick<StoredAttachment, 'mediaType' | 'name' | 'bytes' | 'facts'>;
