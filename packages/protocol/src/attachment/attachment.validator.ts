import { z } from 'zod';
import { lowercaseUuidSchema } from '../id/id.validator.js';
import {
  ATTACHMENT_NAME_PATTERN,
  FORBIDDEN_NAME_RANGES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_FACTS,
  MAX_ATTACHMENT_NAME_CHARS,
  MAX_FACT_KEY_CHARS,
  MAX_FACT_TEXT_CHARS,
  MAX_INLINE_ATTACHMENT_BASE64_CHARS,
  MAX_MEDIA_TYPE_CHARS,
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
