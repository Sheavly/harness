import { z } from 'zod';
import { lowercaseUuidSchema } from '../id/id.validator.js';
import {
  ATTACHMENT_NAME_PATTERN,
  FORBIDDEN_NAME_RANGES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_FACTS,
  MAX_ATTACHMENT_NAME_CHARS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_FACT_KEY_CHARS,
  MAX_FACT_TEXT_CHARS,
  MAX_INLINE_ATTACHMENT_BASE64_CHARS,
  MAX_MEDIA_TYPE_CHARS,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS,
  MEDIA_TYPE_PATTERN,
} from './attachment.constants.js';

/**
 * The stable reference to one stored attachment. Branded, so it can't be passed where another id
 * goes. It names a blob inside one conversation, never a path.
 */
export const attachmentRefSchema = lowercaseUuidSchema.brand<'AttachmentRef'>();

/** A media type: lowercase `type/subtype`. Which ones a run takes is up to its attachment types. */
export const mediaTypeSchema = z.string().max(MAX_MEDIA_TYPE_CHARS).regex(MEDIA_TYPE_PATTERN);

/** Whether `name` holds none of the code points `FORBIDDEN_NAME_RANGES` lists. */
function hasNoForbiddenCharacter(name: string): boolean {
  for (const character of name) {
    const code = character.codePointAt(0) ?? 0;

    if (FORBIDDEN_NAME_RANGES.some(([first, last]) => code >= first && code <= last)) return false;
  }

  return true;
}

/** The name a file had: one name, never a path. It is for people and tools to read, not to trust. */
export const attachmentNameSchema = z
  .string()
  .min(1)
  .max(MAX_ATTACHMENT_NAME_CHARS)
  .regex(ATTACHMENT_NAME_PATTERN)
  .refine((name) => name !== '.' && name !== '..' && name.trim() !== '')
  .refine(hasNoForbiddenCharacter);

/**
 * The query of `POST /conversations/{id}/attachments`: the name the uploaded file had, which is
 * optional and held to the same rules as any attachment name. The media type is the request's own
 * `Content-Type` and the bytes are its body.
 */
export const attachmentUploadQuerySchema = z.object({ name: attachmentNameSchema.exactOptional() });

/**
 * A few facts the attachment's type read from the bytes and keeps with the reference, such as an
 * image's `width` and `height`. Short text or numbers, so a message stays small.
 */
export const attachmentFactsSchema = z
  .record(
    z.string().min(1).max(MAX_FACT_KEY_CHARS),
    z.union([z.string().max(MAX_FACT_TEXT_CHARS), z.number()]),
  )
  .refine((facts) => Object.keys(facts).length <= MAX_ATTACHMENT_FACTS, {
    message: 'an attachment keeps only a few facts',
  });

/**
 * An attachment as a message keeps it: a reference to bytes in the conversation's attachment
 * store, and what is known about them. History, events and streams carry this and never the
 * bytes. Whatever writes one took the facts from the bytes, never from a caller.
 */
export const storedAttachmentSchema = z.object({
  attachment: attachmentRefSchema,
  mediaType: mediaTypeSchema,
  name: attachmentNameSchema.exactOptional(),
  bytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
  facts: attachmentFactsSchema.exactOptional(),
});

/**
 * The attachments of one message: at most `MAX_ATTACHMENTS_PER_MESSAGE`, and at most
 * `MAX_MESSAGE_ATTACHMENT_BYTES` in all. They are references (`StoredAttachment`), so a message
 * stays small however many files it carries; the bytes are in the conversation's attachment store.
 */
export const attachmentListSchema = z
  .array(storedAttachmentSchema)
  .max(MAX_ATTACHMENTS_PER_MESSAGE)
  .refine(
    (attachments) =>
      attachments.reduce((sum, { bytes }) => sum + bytes, 0) <= MAX_MESSAGE_ATTACHMENT_BYTES,
    { message: 'the attachments of one message hold too much data in all' },
  );

/**
 * What a client is told about an attachment of a prompt the model will not see as it is. The
 * reason is a fixed code, never text: `not_seen_by_model` is an image the model does not take
 * natively, which reaches it as a placeholder line. `name` is the file's, as stored.
 */
export const attachmentNoticeSchema = z.object({
  attachment: attachmentRefSchema,
  name: attachmentNameSchema.exactOptional(),
  reason: z.enum(['not_seen_by_model']),
});

/** The notices of one prompt: one per attachment at most, and none is left out of the field. */
export const attachmentNoticesSchema = z
  .array(attachmentNoticeSchema)
  .min(1)
  .max(MAX_ATTACHMENTS_PER_MESSAGE);

/**
 * A file with its bytes in it, as base64: how a tool returns one, and one way a caller hands one
 * over. It is checked by the attachment type for its media type and stored before anything keeps
 * it; it is never kept.
 */
export const inlineAttachmentSchema = z.object({
  mediaType: mediaTypeSchema,
  name: attachmentNameSchema.exactOptional(),
  data: z.base64().min(1).max(MAX_INLINE_ATTACHMENT_BASE64_CHARS),
});

/** An attachment already uploaded to this conversation, named by its reference. */
const attachedAttachmentSchema = z.object({ attachment: attachmentRefSchema });

/**
 * An attachment a caller hands over: its bytes, or the reference of one it uploaded. Exactly one
 * of them, so a request cannot say two things about one file.
 */
export const attachmentInputSchema = z.xor([inlineAttachmentSchema, attachedAttachmentSchema]);

/**
 * The attachments a prompt carries, as a caller hands them over: at most
 * `MAX_ATTACHMENTS_PER_MESSAGE`, and at most `MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS` of
 * inline base64 in all. Both are counted before any byte is decoded. The stored size of the whole
 * message is checked once the files are stored (a reference's size is only known to the store).
 */
export const promptAttachmentsSchema = z
  .array(attachmentInputSchema)
  .max(MAX_ATTACHMENTS_PER_MESSAGE)
  .refine(
    (inputs) =>
      inputs.reduce((sum, input) => sum + ('data' in input ? input.data.length : 0), 0) <=
      MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS,
    { message: 'the inline attachments of one message hold too much data in all' },
  );
