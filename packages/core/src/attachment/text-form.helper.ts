import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { AttachmentError } from '../errors/attachment.errors.js';
import { MAX_ATTACHMENT_TEXT_CHARS } from './attachment.constants.js';
import type { TextAttachmentType } from './attachment.types.js';
import { cutText, visibleText } from './attachment.utils.js';

/**
 * `work`, or a failure when `signal` aborts first, so a `toText` or a store that ignores its
 * signal is still left behind. A signal that is already aborted fails at once (it fires no event to
 * listen for), and the listener is removed when `work` ends, so a long-lived signal does not
 * collect them.
 */
export async function raceAbort<T>(params: { work: Promise<T>; signal: AbortSignal }): Promise<T> {
  const { work, signal } = params;
  const failure = () =>
    new AttachmentError({
      reason: 'unavailable',
      message: 'It took too long.',
      cause: signal.reason,
    });

  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(failure());

    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });

  try {
    // Racing both, even when the signal is already aborted, is what keeps a later failure of the
    // work that is left behind from going unhandled.
    return await Promise.race([work, aborted]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * The text form of a file, from extension code that may be slow, loud or wrong. It gets a signal
 * that aborts after `timeoutMs`, or when `stop` fires, and whatever it throws, or when it runs out
 * of time, the caller gets an `AttachmentError` (the file is named instead). A `toText` that never
 * yields cannot be stopped by any timer: its contract says it must.
 */
export async function textOf(params: {
  type: TextAttachmentType;
  record: StoredAttachment;
  bytes: Uint8Array;
  stop: AbortSignal;
  timeoutMs: number;
}): Promise<string> {
  const { type, record, bytes, stop, timeoutMs } = params;
  const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), stop]);

  try {
    // `toText` is extension code: it may throw at once instead of rejecting, and it may return
    // something that is not text, so both are checked here and nowhere downstream.
    const text = await raceAbort({
      work: Promise.resolve().then(() =>
        // A copy: extension code must not be able to change what the store gave, which a native
        // attachment or another text form reads next.
        type.toText({
          bytes: bytes.slice(),
          mediaType: record.mediaType,
          name: record.name,
          signal,
        }),
      ),
      signal,
    });

    if (typeof text === 'string') return text;

    throw new TypeError('toText did not return text');
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError) throw caughtError;

    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `The ${record.mediaType} text form failed.`,
      cause: caughtError,
    });
  }
}

/**
 * What a text form said, as the model may read it: capped before it is cleaned, so what `toText`
 * returns bounds the work done on it, and cleaned before it is cut, so the counts a note gives and
 * the offset it names are of the text the model is shown. `total` is the real length when the cap
 * cut anything, so it never says a cut file is whole; past the cap the cleaned length is not known
 * without the work the cap avoids, so the raw length stands for it (an upper bound).
 */
export function readableText(raw: string): { whole: string; total: number } {
  const whole = visibleText(cutText({ text: raw, limit: MAX_ATTACHMENT_TEXT_CHARS }));

  return { whole, total: raw.length > MAX_ATTACHMENT_TEXT_CHARS ? raw.length : whole.length };
}
