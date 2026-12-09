import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { Message } from '@sheavly/protocol/message/message.types';
import { AttachmentError } from '../errors/attachment.errors.js';
import { neutralize } from '../text/text.utils.js';
import type { AttachmentTypes } from './attachment-types.service.js';
import { renderAttachmentText, renderLeftOutAttachment } from './attachment.prompt.js';
import {
  MAX_CALL_NATIVE_ATTACHMENTS,
  MAX_CALL_NATIVE_BYTES,
  MAX_CALL_INLINE_TEXT_CHARS,
  MAX_INLINE_TEXT_CHARS,
  MAX_MESSAGE_INLINE_TEXT_CHARS,
  PRESENT_TIMEOUT_MS,
  TEXT_FORM_TIMEOUT_MS,
} from './attachment.constants.js';
import type { AttachmentStore, ProviderMessage, ResolvedAttachment } from './attachment.types.js';
import {
  contentWithLines,
  cutText,
  hasTextForm,
  modelPlaceholder,
  namedLine,
  safeName,
  unavailableLine,
} from './attachment.utils.js';
import { bytesOf, recordOf } from './store-record.helper.js';
import { raceAbort, readableText, textOf } from './text-form.helper.js';

/** How the model gets one attachment: as it is, as text that used part of the budget, or named. */
type Presentation =
  | { kind: 'native'; file: ResolvedAttachment; bytes: number; caption: string }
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
    // The file itself carries no text, so without this line the model could never name it: a tool
    // (`read_attachment`, `start_agent`) takes the reference, which is only ever printed here.
    caption: namedLine(record),
    file: {
      mediaType: record.mediaType,
      ...(name !== '' && { name }),
      // A view of the same memory: the base64 string is the only copy a file needs.
      data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
    },
  };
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

  const raw = await textOf({ type, record, bytes, stop, timeoutMs: textTimeoutMs });
  const { whole, total } = readableText(raw);
  const shown = cutText({ text: whole, limit: Math.min(MAX_INLINE_TEXT_CHARS, budget) });
  const text = neutralize(shown);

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
      lines.push(shown.caption);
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
