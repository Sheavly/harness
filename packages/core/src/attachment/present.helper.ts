import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { Message } from '@sheavly/protocol/message/message.types';
import { AttachmentError } from '../errors/attachment.errors.js';
import { neutralize } from '../text/text.utils.js';
import type { AttachmentTypes } from './attachment-types.service.js';
import { renderAttachmentText, renderLeftOutAttachment } from './attachment.prompt.js';
import {
  MAX_ATTACHMENT_TEXT_CHARS,
  MAX_CALL_NATIVE_ATTACHMENTS,
  MAX_CALL_NATIVE_BYTES,
  MAX_CALL_INLINE_TEXT_CHARS,
  MAX_INLINE_TEXT_CHARS,
  MAX_MESSAGE_INLINE_TEXT_CHARS,
  PRESENT_TIMEOUT_MS,
  TEXT_FORM_TIMEOUT_MS,
} from './attachment.constants.js';
import type {
  AttachmentStore,
  ProviderMessage,
  ResolvedAttachment,
  TextAttachmentType,
} from './attachment.types.js';
import {
  contentWithLines,
  cutText,
  hasTextForm,
  modelPlaceholder,
  namedLine,
  safeName,
  unavailableLine,
  visibleText,
} from './attachment.utils.js';
import { bytesOf, recordOf } from './store-record.helper.js';

/** How the model gets one attachment: as it is, as text that used part of the budget, or named. */
type Presentation =
  | { kind: 'native'; file: ResolvedAttachment; bytes: number }
  | { kind: 'text'; text: string; used: number }
  | { kind: 'named'; text: string };

/** What a call may still carry as it is: bytes of file data, and how many files. */
type NativeBudget = { bytes: number; count: number };

type Presenter = {
  types: AttachmentTypes;
  store: AttachmentStore;
  /** The media types the provider takes as they are. */
  native: readonly string[];
  /** The characters of file text this message may still carry. */
  budget: number;
  /** What the call may still carry as it is: past it a file is named, its bytes never read. */
  nativeBudget: NativeBudget;
  /** Fires when the whole presentation has used its time, or the run was aborted. */
  stop: AbortSignal;
  /** How long one text form may take. */
  textTimeoutMs: number;
};

async function nativeFile(params: {
  store: AttachmentStore;
  record: StoredAttachment;
  stop: AbortSignal;
}): Promise<Presentation> {
  const { store, record, stop } = params;
  const bytes = await raceAbort({ work: bytesOf({ store, record }), signal: stop });
  // The name is cleaned as it is for the model: an adapter may put it in text.
  const name = record.name === undefined ? '' : safeName(record.name);

  return {
    kind: 'native',
    bytes: record.bytes,
    file: {
      mediaType: record.mediaType,
      ...(name !== '' && { name }),
      // A view of the same memory: the base64 string is the only copy a file needs.
      data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
    },
  };
}

/**
 * `work`, or a failure when `signal` aborts first, so a `toText` or a store that ignores its
 * signal is still left behind. A signal that is already aborted fails at once (it fires no event to
 * listen for), and the listener is removed when `work` ends, so a long-lived signal does not
 * collect them.
 */
async function raceAbort<T>(params: { work: Promise<T>; signal: AbortSignal }): Promise<T> {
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
 * that aborts after `TEXT_FORM_TIMEOUT_MS`, or when the presentation's own `stop` fires, and
 * whatever it throws, or when it runs out of time, the file is named instead. A `toText` that
 * never yields cannot be stopped by any timer: its contract says it must.
 */
async function textOf(params: {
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

/** The file's text up to the budget, or `undefined` for a type with no text form. */
async function fileText(params: {
  presenter: Presenter;
  record: StoredAttachment;
}): Promise<Presentation | undefined> {
  const { presenter, record } = params;
  const { types, store, budget, stop, textTimeoutMs } = presenter;
  const type = types.find(record.mediaType);

  if (!hasTextForm(type) || budget <= 0 || stop.aborted) return undefined;

  const bytes = await raceAbort({ work: bytesOf({ store, record }), signal: stop });

  // The time may have run out while the bytes were read.
  if (stop.aborted) return undefined;

  // The text is capped before it is cleaned, so what `toText` returns bounds the work done on it;
  // it is cleaned before it is cut, so the counts the note gives and the offset it names are of the
  // text the model is shown. The note's total is the real length when the cap cut anything, so it
  // never says a cut file is whole.
  const raw = await textOf({ type, record, bytes, stop, timeoutMs: textTimeoutMs });
  const whole = visibleText(cutText({ text: raw, limit: MAX_ATTACHMENT_TEXT_CHARS }));
  const shown = cutText({ text: whole, limit: Math.min(MAX_INLINE_TEXT_CHARS, budget) });
  const text = neutralize(shown);
  // Past the cap the cleaned length is not known without the work the cap avoids, so the raw
  // length stands for it (an upper bound; hidden characters count in it).
  const total = raw.length > MAX_ATTACHMENT_TEXT_CHARS ? raw.length : whole.length;

  return {
    kind: 'text',
    // What the message carries, after escaping, not what the file held: that is what the budget is for.
    used: text.length,
    text: renderAttachmentText({
      placeholder: modelPlaceholder(record),
      ref: record.attachment,
      text,
      shown: shown.length,
      total,
    }),
  };
}

function fitsNativeBudget(params: { record: StoredAttachment; budget: NativeBudget }): boolean {
  const { record, budget } = params;

  return budget.count > 0 && record.bytes <= budget.bytes;
}

async function presentOne(params: {
  presenter: Presenter;
  attachment: StoredAttachment;
}): Promise<Presentation> {
  const { presenter, attachment } = params;
  const { store, native, stop } = presenter;
  let record: StoredAttachment | undefined;

  // Past the call's time nothing more is asked of the store: a long history of files after a slow
  // one must not cost a lookup each.
  if (stop.aborted) return { kind: 'named', text: unavailableLine(attachment.attachment) };

  try {
    // The store's record decides: a message's own type, size or name may be stale or forged, and
    // what the model is told must be what the store holds.
    record = await raceAbort({
      work: recordOf({ store, ref: attachment.attachment }),
      signal: stop,
    });

    if (native.includes(record.mediaType) && !stop.aborted) {
      // The store's recorded size decides, before a byte is read: a file past the call's budget is
      // never fetched, so a long history of large files costs a lookup each, not a read.
      if (fitsNativeBudget({ record, budget: presenter.nativeBudget })) {
        return await nativeFile({ store, record, stop });
      }

      return (
        (await fileText({ presenter, record })) ?? {
          kind: 'named',
          text: renderLeftOutAttachment(namedLine(record)),
        }
      );
    }

    return (await fileText({ presenter, record })) ?? { kind: 'named', text: namedLine(record) };
  } catch (caughtError) {
    // A store rejects with an AttachmentError for what it cannot give (a file deleted, a store that
    // is down), and a text form's failures are made into one: none of them may end the run, so the
    // model is told the file was there, as it is for any file it cannot take. Anything else is a
    // bug, and surfaces. It is named by the store's record when that was read, and otherwise by
    // its reference alone: the message's own type, name and facts may be forged.
    if (caughtError instanceof AttachmentError) {
      const text = record ? namedLine(record) : unavailableLine(attachment.attachment);

      return { kind: 'named', text };
    }

    throw caughtError;
  }
}

async function presentMessage(params: {
  message: Exclude<Message, { role: 'assistant' }>;
  types: AttachmentTypes;
  store: AttachmentStore | undefined;
  native: readonly string[];
  /** The characters of file text the whole call may still carry. */
  callBudget: number;
  /** What the whole call may still carry as it is. */
  callNative: NativeBudget;
  stop: AbortSignal;
  signal: AbortSignal | undefined;
  textTimeoutMs: number;
}): Promise<{ message: ProviderMessage; used: number; usedNative: NativeBudget }> {
  const { message, types, store, native, callBudget, callNative, stop, signal } = params;
  const { textTimeoutMs } = params;
  const { attachments = [], ...rest } = message;
  const files: ResolvedAttachment[] = [];
  const lines: string[] = [];
  let budget = Math.min(MAX_MESSAGE_INLINE_TEXT_CHARS, callBudget);
  let used = 0;
  const usedNative: NativeBudget = { bytes: 0, count: 0 };

  for (const attachment of attachments) {
    // The run's own abort ends the presentation; the call's deadline only names what is left.
    signal?.throwIfAborted();

    // With no store nothing about the message's own claims can be checked, so only the reference
    // is shown.
    const shown = store
      ? await presentOne({
          presenter: {
            types,
            store,
            native,
            budget,
            nativeBudget: {
              bytes: callNative.bytes - usedNative.bytes,
              count: callNative.count - usedNative.count,
            },
            stop,
            textTimeoutMs,
          },
          attachment,
        })
      : ({
          kind: 'named',
          text: unavailableLine(attachment.attachment),
        } satisfies Presentation);

    if (shown.kind === 'native') {
      files.push(shown.file);
      usedNative.bytes += shown.bytes;
      usedNative.count += 1;
      continue;
    }

    lines.push(shown.text);

    if (shown.kind === 'text') {
      budget -= shown.used;
      used += shown.used;
    }
  }

  const content = contentWithLines({ content: message.content, lines });

  return {
    message: { ...rest, content, ...(files.length > 0 && { attachments: files }) },
    used,
    usedNative,
  };
}

/**
 * The messages as a provider is sent them. Each attachment reaches the model in the best form the
 * provider takes: as it is when its media type is in `native` (the bytes read from `store`, as
 * base64); otherwise as text, when its type has a text form, up to a budget and with its reference
 * so the rest can be read; otherwise as a placeholder line that still holds its reference. One
 * that cannot be read becomes a placeholder too, so a call goes on without it. What the store
 * holds about an attachment, not what the message says, decides how it is shown.
 *
 * The whole history shares one text budget (`MAX_CALL_INLINE_TEXT_CHARS`), one native budget
 * (`MAX_CALL_NATIVE_BYTES` of the store's recorded sizes and `MAX_CALL_NATIVE_ATTACHMENTS` files)
 * and one deadline (`PRESENT_TIMEOUT_MS`), spent on the newest messages first: an older attachment
 * past any is named (a native one, whose bytes are then never read, says it was left out to keep
 * the request small), so a long history of files cannot grow a call or hold it up. `signal` is the run's own
 * abort: it ends the presentation by throwing its reason. The messages are not changed.
 */
export async function presentMessages(params: {
  types: AttachmentTypes;
  store: AttachmentStore | undefined;
  native: readonly string[];
  messages: readonly Message[];
  signal?: AbortSignal | undefined;
  /** The deadlines, `PRESENT_TIMEOUT_MS` and `TEXT_FORM_TIMEOUT_MS` unless a test shortens them. */
  presentTimeoutMs?: number | undefined;
  textTimeoutMs?: number | undefined;
}): Promise<ProviderMessage[]> {
  const { types, store, native, messages, signal } = params;
  const { presentTimeoutMs = PRESENT_TIMEOUT_MS, textTimeoutMs = TEXT_FORM_TIMEOUT_MS } = params;
  const stop = AbortSignal.any([
    AbortSignal.timeout(presentTimeoutMs),
    ...(signal ? [signal] : []),
  ]);
  const newestFirst: ProviderMessage[] = [];
  let callBudget = MAX_CALL_INLINE_TEXT_CHARS;
  const callNative: NativeBudget = {
    bytes: MAX_CALL_NATIVE_BYTES,
    count: MAX_CALL_NATIVE_ATTACHMENTS,
  };

  for (const message of messages.toReversed()) {
    if (message.role === 'assistant') {
      newestFirst.push(message);
      continue;
    }

    const presented = await presentMessage({
      message,
      types,
      store,
      native,
      callBudget,
      callNative: { ...callNative },
      stop,
      signal,
      textTimeoutMs,
    });

    callBudget -= presented.used;
    callNative.bytes -= presented.usedNative.bytes;
    callNative.count -= presented.usedNative.count;
    newestFirst.push(presented.message);
  }

  // An abort during the last attachment is not seen at the top of a loop.
  signal?.throwIfAborted();

  return newestFirst.toReversed();
}
