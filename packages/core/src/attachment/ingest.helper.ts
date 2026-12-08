import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_INLINE_ATTACHMENT_BASE64_CHARS,
  MAX_MESSAGE_ATTACHMENT_BYTES,
} from '@sheavly/protocol/attachment/attachment.constants';
import type {
  AttachmentFacts,
  AttachmentInput,
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import {
  attachmentFactsSchema,
  attachmentInputSchema,
  attachmentNameSchema,
  mediaTypeSchema,
} from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../errors/attachment.errors.js';
import { validate } from '../validation/validation.validator.js';
import type { AttachmentTypes } from './attachment-types.service.js';
import type {
  AttachmentBytes,
  AttachmentStore,
  ImageFit,
  LeftoverFile,
} from './attachment.types.js';
import { fitImage } from './fit-image.helper.js';
import { undoPuts } from './ingest-rollback.helper.js';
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

/** An input after checking: a file ready to be stored, or the record of one already stored. */
type Checked = { reference: StoredAttachment } | { put: Parameters<AttachmentStore['put']>[0] };

/**
 * Checks one input without storing anything: a reference is looked up, and inline bytes are
 * decoded, made to fit the model in use when `fit` says so and a fitter takes them (an image
 * becomes one file or a few), and read by the attachment type for their media type (which says
 * whether they are the file they claim to be). A reference is one file; inline bytes may be several.
 */
async function checkInput(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  input: AttachmentInput;
  fit?: ImageFit | undefined;
  signal?: AbortSignal | undefined;
}): Promise<Checked[]> {
  const { types, store, fit, signal } = params;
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

  if ('attachment' in checked.data) {
    return [{ reference: await recordOf({ store, ref: checked.data.attachment }) }];
  }

  const { mediaType, name, data } = checked.data;
  const file = { bytes: Buffer.from(data, 'base64'), mediaType, name };
  const fitted = await fitImage({ fit, file, signal });

  return fitted.files.map((each) => checkedBytes({ types, file: each, account: fitted.account }));
}

/**
 * The size bound and the attachment type's reading of bytes already in memory. `account` is what
 * a fitter did to make the file fit, kept with the facts so a client can show it.
 */
function checkedBytes(params: {
  types: AttachmentTypes;
  file: AttachmentBytes;
  account?: string | undefined;
}): Checked {
  const { types, file, account } = params;
  const { bytes, mediaType, name } = file;

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `A file must hold between 1 byte and ${MAX_ATTACHMENT_BYTES} bytes; this one holds ${bytes.byteLength}.`,
    });
  }

  const read = inspectedFacts({ types, file });
  const facts = account === undefined ? read : keptWithAccount({ facts: read, account });

  return { put: { bytes, mediaType, name, facts } };
}

/** `facts` and the account of the fitting, unless that would not fit a message (too many facts). */
function keptWithAccount(params: { facts: AttachmentFacts; account: string }): AttachmentFacts {
  const merged = attachmentFactsSchema.safeParse({ ...params.facts, fitted: params.account });

  return merged.success ? merged.data : params.facts;
}

/** Refuses a set of files that no message could hold: too many files, or more bytes than allowed. */
function assertWithinMessage(checked: readonly Checked[]): void {
  const bytes = checked.reduce(
    (sum, item) => sum + ('put' in item ? item.put.bytes.byteLength : item.reference.bytes),
    0,
  );

  if (checked.length > MAX_ATTACHMENTS_PER_MESSAGE || bytes > MAX_MESSAGE_ATTACHMENT_BYTES) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `Fitting the images makes ${checked.length} files and ${bytes} bytes, more than a message may hold (${MAX_ATTACHMENTS_PER_MESSAGE} files, ${MAX_MESSAGE_ATTACHMENT_BYTES} bytes). Send fewer or smaller images.`,
    });
  }
}

/**
 * Keeps the files of `checked` in order and returns what a message holds for each. `created`
 * collects the references this call made, as it goes, so the caller can take them back.
 */
async function storeChecked(params: {
  store: AttachmentStore;
  checked: readonly Checked[];
  created: AttachmentRef[];
  signal?: AbortSignal | undefined;
}): Promise<StoredAttachment[]> {
  const { store, checked, created, signal } = params;
  const stored: StoredAttachment[] = [];

  for (const item of checked) {
    signal?.throwIfAborted();

    if ('reference' in item) {
      stored.push(item.reference);
      continue;
    }

    const record = await putChecked({ store, put: item.put });

    created.push(record.attachment);
    stored.push(record);
  }

  signal?.throwIfAborted();

  return stored;
}

/**
 * Keeps the attachments a caller handed over, in order, and returns what a message holds for
 * each. Inline bytes are checked by the attachment type for their media type and then stored; a
 * reference is looked up, so what a message holds is always what the store knows, never what a
 * caller claimed.
 *
 * All or nothing: every input is decoded and checked before the first put, so an invalid file
 * never leaves the valid ones before it behind. When a later put fails, or `signal` aborts after
 * some puts, the files this call stored are deleted (never a reference input, which was stored
 * before) and the original failure is thrown; see `undoPuts` for a delete that fails too. `put`
 * takes no signal, so one running at the abort finishes and is then deleted. A file that cannot be
 * deleted is told to `onLeftover` when the failure is not an `AttachmentError` (an abort's reason,
 * which is thrown unchanged); an `AttachmentError` carries them on its `cause`.
 *
 * @throws AttachmentError `unsupported_type`, `invalid_attachment`, `quota_exceeded`, or
 * `not_found` for a reference that is not of this conversation; the signal's reason on abort.
 */
export async function ingestAttachments(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  inputs: readonly AttachmentInput[];
  /** Makes an image past what the model in use takes fit, so it is kept and not refused. */
  fit?: ImageFit | undefined;
  signal?: AbortSignal | undefined;
  onLeftover?: ((leftovers: readonly LeftoverFile[]) => void) | undefined;
}): Promise<StoredAttachment[]> {
  const { types, store, inputs, fit, signal, onLeftover } = params;
  const checked: Checked[] = [];

  for (const input of inputs) {
    checked.push(...(await checkInput({ types, store, input, fit, signal })));

    // A fitter makes an input several files: the message is held to what one may hold as they come,
    // before the next image is decoded and before anything is stored.
    if (fit) assertWithinMessage(checked);
  }

  const created: AttachmentRef[] = [];

  try {
    return await storeChecked({ store, checked, created, signal });
  } catch (caughtError) {
    throw await undoPuts({ store, refs: created, failure: caughtError, onLeftover });
  }
}

/**
 * `ingestAttachment` for a file already in memory as bytes (an upload's body), so nothing is
 * encoded to base64 and decoded again, which would hold the file three or four times over. The
 * same checks: the media type and name are well formed, the size is between 1 byte and
 * `MAX_ATTACHMENT_BYTES`, the type for the media type reads the bytes, and the file is taken back
 * on an abort or a failed put. An internal input, never part of the protocol's schemas.
 *
 * @throws AttachmentError as `ingestAttachments` does (never `not_found`); the signal's reason on abort.
 */
export async function ingestAttachmentBytes(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  file: AttachmentBytes;
  /**
   * Makes an image past what the model in use takes fit. An upload answers with one file, so an
   * image a fitter would cut into tiles is refused here, saying to send it in a prompt.
   */
  fit?: ImageFit | undefined;
  signal?: AbortSignal | undefined;
  onLeftover?: ((leftovers: readonly LeftoverFile[]) => void) | undefined;
}): Promise<StoredAttachment> {
  const { types, store, file: uploaded, fit, signal, onLeftover } = params;
  const fitted = await fitImage({ fit, file: uploaded, signal });
  const [file, ...tiles] = fitted.files;

  if (!file || tiles.length > 0) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message:
        'The image is too long to be one file the model takes. Send it in a prompt, where it can be split into several images, or crop it.',
    });
  }

  const { mediaType, name } = file;

  signal?.throwIfAborted();

  if (
    !mediaTypeSchema.safeParse(mediaType).success ||
    (name !== undefined && !attachmentNameSchema.safeParse(name).success)
  ) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message:
        'The attachment is not well formed: it needs a lowercase media type and a name that is one name if it has one.',
    });
  }

  const checked = checkedBytes({ types, file, account: fitted.account });
  const created: AttachmentRef[] = [];

  try {
    const [stored] = await storeChecked({ store, checked: [checked], created, signal });

    if (stored) return stored;

    throw new AttachmentError({ reason: 'unavailable', message: 'The attachment was not kept.' });
  } catch (caughtError) {
    throw await undoPuts({ store, refs: created, failure: caughtError, onLeftover });
  }
}

/** `ingestAttachments` for one input: the same checks, and the file is taken back on an abort. */
export async function ingestAttachment(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  input: AttachmentInput;
  signal?: AbortSignal | undefined;
}): Promise<StoredAttachment> {
  const { input, ...rest } = params;
  const [stored] = await ingestAttachments({ ...rest, inputs: [input] });

  if (!stored) {
    throw new AttachmentError({ reason: 'unavailable', message: 'The attachment was not kept.' });
  }

  return stored;
}
