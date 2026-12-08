import { MAX_LISTED_MEDIA_TYPES } from './tool-attachments.constants.js';
import type { AttachmentRefusal } from './tool-attachments.types.js';

/**
 * The line a tool result gets when the run has no attachment store: the text is kept, and the
 * model is told the files it expected to read are not there, so it does not look for them.
 * @system-prompt-review
 */
export function noAttachmentStoreNote(count: number): string {
  const files =
    count === 1
      ? 'The 1 file this tool returned was'
      : `The ${count} files this tool returned were`;

  return `[This run cannot keep attachments. ${files} dropped; only the text above was kept.]`;
}

/** The first `MAX_LISTED_MEDIA_TYPES` media types, and how many more the run takes. */
function acceptedList(accepted: readonly string[]): string {
  const listed = accepted.slice(0, MAX_LISTED_MEDIA_TYPES).join(', ');
  const more = accepted.length - MAX_LISTED_MEDIA_TYPES;

  return more > 0 ? `${listed} and ${more} more` : listed;
}

/**
 * The line a tool result gets for each file the run could not keep, so the model knows which
 * one is missing and why, and does not refer to it. `name` is the tool's own, already made safe
 * (one line, no tag, no brackets) and then quoted, so it reads as a quoted name and cannot run on
 * into the sentence around it.
 * @system-prompt-review
 */
export function attachmentNotKept(params: {
  position: number;
  name: string | undefined;
  refusal: AttachmentRefusal;
}): string {
  const { position, name, refusal } = params;
  const label =
    name === undefined || name === ''
      ? `file ${position}`
      : `file ${position} (named ${JSON.stringify(name)})`;

  switch (refusal.reason) {
    case 'quota_exceeded':
      return `[The ${label} was not kept: this conversation already holds as many attachments as it may.]`;
    case 'unsupported_type':
      return `[The ${label} was not kept: this run does not take that media type. It takes: ${acceptedList(refusal.accepted)}.]`;
    case 'invalid_attachment':
      return `[The ${label} was not kept: its data is not a valid file of the media type it states. An image is also refused when a side is too many pixels long (a full-page screenshot, say): scale it to at most 4000 pixels on its longest side, or crop it, then return it again.]`;
    case 'image_too_large':
      return `[The ${label} was not kept: a side of the image is longer than ${refusal.maxSide} pixels, the most the model in use takes. Scale it down to fit, or crop it, then return it again.]`;
    case 'unavailable':
      return `[The ${label} was not kept: it could not be stored.]`;
  }
}
