import type { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { AttachmentFitters } from '@sheavly/core/attachment/attachment-fitters.service';
import type {
  AttachmentStore,
  ImageFit,
  RunAttachments,
} from '@sheavly/core/attachment/attachment.types';
import { safeName } from '@sheavly/core/attachment/attachment.utils';
import { imageFitOf } from '@sheavly/core/attachment/fit-image.helper';
import { ingestAttachments } from '@sheavly/core/attachment/ingest.helper';
import { pastImageSide } from '@sheavly/core/attachment/inspect-image.utils';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { NativeLimits } from '@sheavly/core/provider/provider.types';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_MESSAGE_ATTACHMENT_BYTES,
} from '@sheavly/protocol/attachment/attachment.constants';
import type {
  InlineAttachment,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { ToolMessage } from '@sheavly/protocol/message/message.types';
import { validate } from '@sheavly/core/validation/validation.validator';
import { inlineAttachmentSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { attachmentNotKept, noAttachmentStoreNote } from './tool-attachments.prompt.js';
import type { AttachmentRefusal } from './tool-attachments.types.js';

/**
 * What the model is told about a failed ingest: the reason, never the error's own message, which
 * a store may fill with a path or a host detail. Anything that is not an `AttachmentError` (a
 * store that throws something else) is as unavailable as a store that is down.
 */
function refusalOf(params: { error: unknown; types: AttachmentTypes }): AttachmentRefusal {
  const { error, types } = params;

  if (!(error instanceof AttachmentError)) return { reason: 'unavailable' };

  switch (error.reason) {
    case 'quota_exceeded':
      return { reason: 'quota_exceeded' };
    case 'unsupported_type':
      return { reason: 'unsupported_type', accepted: types.mediaTypes() };
    case 'invalid_attachment':
      return { reason: 'invalid_attachment' };
    case 'not_found':
    case 'unavailable':
      return { reason: 'unavailable' };
  }
}

/**
 * The refusal for an image with a side past what the model in use takes, when its API states a
 * limit: such an image would be refused by the API on every turn, so it is not kept at all.
 */
function imageTooLarge(params: {
  file: InlineAttachment;
  limits: NativeLimits | undefined;
}): AttachmentRefusal | undefined {
  const maxSide = params.limits?.maxImageSide;

  if (maxSide === undefined || !pastImageSide({ data: params.file.data, maxSide })) {
    return undefined;
  }

  return { reason: 'image_too_large', maxSide };
}

/**
 * How a tool's image is made to fit the model in use: with a fitter for its media type the ingest
 * fits it (and refuses it if it cannot); without one, an image past the limit is refused here, with
 * the limit named.
 */
function fitOrRefuse(params: {
  file: InlineAttachment;
  fitters: AttachmentFitters | undefined;
  limits: NativeLimits | undefined;
}): { fit: ImageFit | undefined; tooLarge: AttachmentRefusal | undefined } {
  const { file, fitters, limits } = params;
  const fit = imageFitOf({ fitters, limits });
  const fitted = fit?.fitters.find(file.mediaType) !== undefined;

  return { fit, tooLarge: fitted ? undefined : imageTooLarge({ file, limits }) };
}

/** What became of one file of a tool result: the files kept for it, a refusal, or the abort. */
type KeptOne = { stored: StoredAttachment[] } | { refusal: AttachmentRefusal } | { aborted: true };

/**
 * Keeps one file of a tool result, as the files a fitter makes of it when it is an image past the
 * limit. A fitter may make several files of one, so what the result already keeps and what this
 * adds are held to what a message holds: past it the new files are deleted again and the file is
 * refused as the conversation's quota is (the files kept so far are untouched).
 */
async function keepOne(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  file: InlineAttachment;
  fit: ImageFit | undefined;
  kept: readonly StoredAttachment[];
  signal: AbortSignal;
}): Promise<KeptOne> {
  const { types, store, file, fit, kept, signal } = params;

  try {
    const stored = await ingestAttachments({ types, store, inputs: [file], fit, signal });
    const all = [...kept, ...stored];
    const bytes = all.reduce((sum, each) => sum + each.bytes, 0);

    if (all.length <= MAX_ATTACHMENTS_PER_MESSAGE && bytes <= MAX_MESSAGE_ATTACHMENT_BYTES) {
      return { stored };
    }

    await deleteKept({ store, kept: stored });

    return { refusal: { reason: 'quota_exceeded' } };
  } catch (caughtError) {
    if (signal.aborted) return { aborted: true };

    return { refusal: refusalOf({ error: caughtError, types }) };
  }
}

/** The file's name made safe for the model, when it has one: a hook's file is not checked yet. */
function nameOf(file: unknown): string | undefined {
  if (typeof file !== 'object' || file === null || !('name' in file)) return undefined;

  return typeof file.name === 'string' ? safeName(file.name) : undefined;
}

/** `message` with `notes` on lines after its text. */
function withNotes(params: { message: ToolMessage; notes: readonly string[] }): ToolMessage {
  const { message, notes } = params;

  return { ...message, content: [message.content, ...notes].join('\n') };
}

/**
 * Deletes files kept for a tool result that no message will hold (the call aborted, or its result
 * was replaced by the stop placeholder). Best effort: a store that cannot delete one leaves it
 * until the conversation is deleted, and the stopped call has nobody to tell. Only for files the
 * call kept itself, which are new by construction, never for a result a message holds.
 */
export async function deleteKept(params: {
  store: AttachmentStore;
  kept: readonly StoredAttachment[];
}): Promise<void> {
  const { store, kept } = params;

  await Promise.allSettled(kept.map(({ attachment }) => store.delete(attachment)));
}

/**
 * Puts the files a tool returned in the run's store and the references on its result message, so
 * history holds references and never bytes. Files are kept one after another, in order: one the
 * run cannot keep (a quota that ran out, a type it does not take, bytes that are not the file they
 * claim, a store that is down or lies) leaves a line in the result's text saying which and why,
 * and never fails the call. A run with no store keeps the text, drops the files and says so.
 *
 * `inline` is what the result holds after every `aroundToolCall` hook, which is plain code that
 * may return anything, so each file is checked again with the schema of a tool's own files: only
 * inline files are taken, never a reference to a file already stored (a hook could name another
 * conversation's). One that is not inline is refused like bytes that are not a valid file.
 *
 * `signal` is passed to the ingest: once it aborts no further file is offered to the store, since
 * the call is being stopped and its result replaced. A file whose put finished after the stop is
 * deleted again by `ingestAttachment`, and so are the files already kept for earlier results of
 * the same call (`deleteKept`): the call keeps its files as a group or none once it aborts, since
 * no message holds them yet. A result that is replaced by the stop placeholder after this returned
 * is the caller's to clean up (`deleteKept` on its attachments).
 */
export async function keepToolAttachments(params: {
  message: ToolMessage;
  inline: readonly InlineAttachment[] | undefined;
  attachments: RunAttachments | undefined;
  /** What the model in use refuses of a file, read at the call: its limit applies to each image. */
  limits?: NativeLimits | undefined;
  signal: AbortSignal;
}): Promise<ToolMessage> {
  const { message, inline: returned = [], attachments, limits, signal } = params;

  if (returned.length === 0) return message;

  if (!attachments) return withNotes({ message, notes: [noAttachmentStoreNote(returned.length)] });

  const { types, store } = attachments;
  const kept: StoredAttachment[] = [];
  const notes: string[] = [];

  for (const [index, returnedFile] of returned.entries()) {
    if (signal.aborted) {
      await deleteKept({ store, kept });

      return withNotes({ message, notes });
    }

    const checked = validate({ schema: inlineAttachmentSchema, input: returnedFile });
    const name = nameOf(returnedFile);
    const note = (refusal: AttachmentRefusal) =>
      attachmentNotKept({ position: index + 1, name, refusal });

    if (!checked.success) {
      notes.push(note({ reason: 'invalid_attachment' }));
      continue;
    }

    const { fit, tooLarge } = fitOrRefuse({
      file: checked.data,
      fitters: attachments.fitters,
      limits,
    });

    if (tooLarge) {
      notes.push(note(tooLarge));
      continue;
    }

    const outcome = await keepOne({ types, store, file: checked.data, fit, kept, signal });

    // The abort is not the file's fault: no note, and the call keeps none of its files.
    if ('aborted' in outcome) {
      await deleteKept({ store, kept });

      return withNotes({ message, notes });
    }

    if ('refusal' in outcome) {
      notes.push(note(outcome.refusal));
    } else {
      kept.push(...outcome.stored);
    }
  }

  return { ...withNotes({ message, notes }), ...(kept.length > 0 && { attachments: kept }) };
}
