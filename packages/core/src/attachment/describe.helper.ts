import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../errors/attachment.errors.js';
import { PRESENT_TIMEOUT_MS } from './attachment.constants.js';
import type { AttachmentDescription, AttachmentStore } from './attachment.types.js';
import { recordOf } from './store-record.helper.js';
import { raceAbort } from './text-form.helper.js';

/**
 * The store's record of the attachment `attachment` names, checked to be well formed and the one
 * asked for (`recordOf`), without its bytes. A reference that is malformed, unknown or of another
 * conversation is `not_found` with nothing else said; a store that fails or answers wrongly is
 * `unavailable`.
 *
 * @throws the abort reason when `signal` aborts: the caller's own stop is not an answer.
 */
export async function describeAttachment(params: {
  store: AttachmentStore;
  attachment: string;
  signal: AbortSignal;
  /** The deadline, `PRESENT_TIMEOUT_MS` unless a test shortens it. */
  timeoutMs?: number | undefined;
}): Promise<AttachmentDescription> {
  const { store, signal, timeoutMs = PRESENT_TIMEOUT_MS } = params;
  const parsed = attachmentRefSchema.safeParse(params.attachment);

  if (!parsed.success) return { status: 'not_found' };

  signal.throwIfAborted();

  try {
    const attachment = await raceAbort({
      work: recordOf({ store, ref: parsed.data }),
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]),
    });

    return { status: 'found', attachment };
  } catch (caughtError) {
    // An abort of the caller's is the caller's to see; a deadline or a store's failure is an answer.
    signal.throwIfAborted();

    if (!(caughtError instanceof AttachmentError)) throw caughtError;

    return { status: caughtError.reason === 'not_found' ? 'not_found' : 'unavailable' };
  }
}
