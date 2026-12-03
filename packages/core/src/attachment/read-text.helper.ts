import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../errors/attachment.errors.js';
import { neutralize } from '../text/text.utils.js';
import type { AttachmentTypes } from './attachment-types.service.js';
import {
  MAX_READ_ATTACHMENT_CHARS,
  PRESENT_TIMEOUT_MS,
  TEXT_FORM_TIMEOUT_MS,
} from './attachment.constants.js';
import { renderAttachmentWindow } from './attachment.prompt.js';
import type { AttachmentStore, AttachmentTextRead } from './attachment.types.js';
import { cutText, hasTextForm, modelPlaceholder } from './attachment.utils.js';
import { bytesOf, recordOf } from './store-record.helper.js';
import { raceAbort, readableText, textOf } from './text-form.helper.js';

/**
 * A window of the text form of one attachment of this conversation, as the model reads it in a
 * message: the type's `toText` under the same time limit, cap, cleaning and neutralization as a
 * presentation (it is the same code), the window cut from the cleaned text so `offset`, `total` and
 * the offset the note names count the characters the model was shown, and the same fenced envelope.
 *
 * `length` is held to `MAX_READ_ATTACHMENT_CHARS`. A reference that is malformed, unknown or of
 * another conversation is `not_found` with nothing else said; a store or a text form that fails is
 * `unavailable`; a type with no text form is `no_text_form`. It never returns bytes.
 *
 * @throws the abort reason when `signal` aborts: the caller's own stop is not an answer.
 */
export async function readAttachmentText(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  attachment: string;
  offset: number;
  length: number;
  signal: AbortSignal;
  /** The deadlines, `PRESENT_TIMEOUT_MS` and `TEXT_FORM_TIMEOUT_MS` unless a test shortens them. */
  readTimeoutMs?: number | undefined;
  textTimeoutMs?: number | undefined;
}): Promise<AttachmentTextRead> {
  const { signal, readTimeoutMs = PRESENT_TIMEOUT_MS } = params;
  const parsed = attachmentRefSchema.safeParse(params.attachment);

  if (!parsed.success) return { status: 'not_found' };

  signal.throwIfAborted();

  try {
    return await windowOf({
      ...params,
      ref: parsed.data,
      stop: AbortSignal.any([AbortSignal.timeout(readTimeoutMs), signal]),
    });
  } catch (caughtError) {
    // An abort of the caller's is the caller's to see; a deadline or a store's failure is an answer.
    signal.throwIfAborted();

    if (!(caughtError instanceof AttachmentError)) throw caughtError;

    return { status: caughtError.reason === 'not_found' ? 'not_found' : 'unavailable' };
  }
}

async function windowOf(params: {
  types: AttachmentTypes;
  store: AttachmentStore;
  ref: Parameters<AttachmentStore['info']>[0];
  offset: number;
  length: number;
  stop: AbortSignal;
  textTimeoutMs?: number | undefined;
}): Promise<AttachmentTextRead> {
  const { types, store, ref, offset, length, stop, textTimeoutMs = TEXT_FORM_TIMEOUT_MS } = params;
  // The store's record decides what the file is, never anything the caller said about it.
  const record = await raceAbort({ work: recordOf({ store, ref }), signal: stop });
  const type = types.find(record.mediaType);

  if (!hasTextForm(type)) return { status: 'no_text_form' };

  const bytes = await raceAbort({ work: bytesOf({ store, record }), signal: stop });
  const raw = await textOf({ type, record, bytes, stop, timeoutMs: textTimeoutMs });
  const { whole, total } = readableText(raw);

  // An empty text is whole at 0 and nothing is past its end there.
  // Past the cap the readable length, not the raw one, is what an offset can reach, so the answer
  // names it and its hint stays true; the window notes keep `total` as the presentation shows it.
  if (offset > 0 && offset >= whole.length) return { status: 'past_end', total: whole.length };

  const shown = cutText({
    text: whole.slice(offset).toWellFormed(),
    limit: Math.min(length, MAX_READ_ATTACHMENT_CHARS),
  });

  return {
    status: 'text',
    text: renderAttachmentWindow({
      placeholder: modelPlaceholder(record),
      ref: record.attachment,
      text: neutralize(shown),
      offset,
      shown: shown.length,
      total,
    }),
  };
}
