import {
  MAX_ATTACHMENT_BYTES,
  MAX_INLINE_ATTACHMENT_BASE64_CHARS,
} from '@sheavly/protocol/attachment/attachment.constants';
import type {
  AttachmentFacts,
  AttachmentInput,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import {
  attachmentFactsSchema,
  attachmentInputSchema,
} from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../errors/attachment.errors.js';
import { validate } from '../validation/validation.validator.js';
import type { AttachmentTypes } from './attachment-types.service.js';
import type { AttachmentBytes, AttachmentStore } from './attachment.types.js';
import { putChecked, recordOf } from './store-record.helper.js';

/** What the type read, or a refusal that says the file is not what it claims to be. */
function inspectedFacts(params: {
  types: AttachmentTypes;
  file: AttachmentBytes;
}): AttachmentFacts {
  const { types, file } = params;
  const type = types.require(file.mediaType);

  try {
    const facts = type.inspect(file);
    const checked = attachmentFactsSchema.safeParse(facts);

    if (checked.success) return checked.data;

    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `The ${file.mediaType} type kept facts that do not fit a message.`,
      cause: checked.error,
    });
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError) throw caughtError;

    // An extension's `inspect` may throw anything on hostile bytes; the caller sees one failure.
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `The data could not be read as ${file.mediaType}. Send the file itself, unchanged.`,
      cause: caughtError,
    });
  }
}

/**
 * Keeps an attachment a caller handed over and returns what a message holds for it. Inline bytes
 * are checked by the attachment type for their media type (which says whether they are the file
 * they claim to be) and then stored; a reference is looked up, so what a message holds is always
 * what the store knows, never what a caller claimed.
 *
 * `signal` is checked before the work and again after the put, and throws its reason when it has
 * aborted. The store has no delete and `put` takes no signal, so a put that finished after the
 * abort stays in the store, unreferenced, until the conversation is deleted, and counts against
 * its quota: the check keeps the caller from going on, it cannot take the file back.
 *
 * @throws AttachmentError `unsupported_type`, `invalid_attachment`, `quota_exceeded`, or
 * `not_found` for a reference that is not of this conversation; the signal's reason on abort.
 */
export async function ingestAttachment(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  input: AttachmentInput;
  signal?: AbortSignal | undefined;
}): Promise<StoredAttachment> {
  const { types, store, signal } = params;
  const { input } = params;

  signal?.throwIfAborted();

  // Before parsing or decoding, which cost as much as the data is long: a caller that did not
  // parse the input with its schema is held to the same bound.
  if (
    typeof input === 'object' &&
    input !== null &&
    'data' in input &&
    typeof input.data === 'string' &&
    input.data.length > MAX_INLINE_ATTACHMENT_BASE64_CHARS
  ) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `A file must hold at most ${MAX_ATTACHMENT_BYTES} bytes; this one is larger.`,
    });
  }

  const checked = validate({ schema: attachmentInputSchema, input });

  if (!checked.success) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message:
        'The attachment is not well formed: it needs a lowercase media type, a name that is one name if it has one, and base64 data, or the reference of one already uploaded.',
      cause: checked.error,
    });
  }

  if ('attachment' in checked.data) return recordOf({ store, ref: checked.data.attachment });

  const { mediaType, name, data } = checked.data;
  const bytes = Buffer.from(data, 'base64');

  if (bytes.length === 0 || bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `A file must hold between 1 byte and ${MAX_ATTACHMENT_BYTES} bytes; this one holds ${bytes.length}.`,
    });
  }

  const facts = inspectedFacts({ types, file: { bytes, mediaType, name } });

  const stored = await putChecked({ store, put: { bytes, mediaType, name, facts } });

  signal?.throwIfAborted();

  return stored;
}

/**
 * `ingestAttachment` for each of `inputs`, in order, so a quota that runs out refuses the later
 * ones and nothing after the failure is kept.
 */
export async function ingestAttachments(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  inputs: readonly AttachmentInput[];
  signal?: AbortSignal | undefined;
}): Promise<StoredAttachment[]> {
  const { types, store, inputs, signal } = params;
  const stored: StoredAttachment[] = [];

  for (const input of inputs) {
    stored.push(await ingestAttachment({ types, store, input, signal }));
  }

  return stored;
}
