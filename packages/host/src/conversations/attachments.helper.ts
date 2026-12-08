import type { AttachmentStore, LeftoverFile } from '@sheavly/core/attachment/attachment.types';
import { imageFitOf } from '@sheavly/core/attachment/fit-image.helper';
import { ingestAttachments } from '@sheavly/core/attachment/ingest.helper';
import { recordOf } from '@sheavly/core/attachment/store-record.helper';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS,
} from '@sheavly/protocol/attachment/attachment.constants';
import type {
  AttachmentInput,
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { QueuedPrompts } from '@sheavly/protocol/server/server.types';
import { queuedPromptsSchema } from '@sheavly/protocol/server/server.validator';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { LiveConversation, QueuedEntry } from './conversations.types.js';
import { keepsCurrentLine } from './queued-lines.utils.js';
import {
  inlineBase64CharsOf,
  inlineBytesOf,
  referencedRefsOf,
  refusedMediaTypeIn,
  totalBytesOf,
} from './attachments.utils.js';

/**
 * The attachment types and store of `live`, which a conversation may not keep.
 *
 * @throws ConversationsError `bad_request` when the conversation keeps no attachments.
 */
export function requireAttachments(
  live: LiveConversation,
): NonNullable<LiveConversation['attachments']> {
  if (live.attachments) return live.attachments;

  throw new ConversationsError({
    reason: 'bad_request',
    message: 'This conversation keeps no attachments: send the prompt without them',
  });
}

/**
 * Stores the attachments a prompt carries in conversation `live`'s attachment store and returns
 * the references its user message will hold, in order. It runs before the prompt is accepted: a
 * prompt that fails here has made no history entry, no stream entry and no run.
 *
 * Held here, from the message's own limits and before any byte is decoded: at most
 * `MAX_ATTACHMENTS_PER_MESSAGE` attachments, at most
 * `MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS` of inline data, and no media type the run does not
 * take (so the commonest mistake, a file of the wrong kind, stores nothing). Each file is then
 * checked by its attachment type and stored by `ingestAttachments`. The size of the whole message
 * (the inline data it declares and the stored size of the files it names) is held to
 * `MAX_MESSAGE_ATTACHMENT_BYTES` before the first file is stored.
 *
 * All or nothing: `ingestAttachments` checks every file before it stores one and deletes what it
 * stored when a later put fails or `signal` aborts, so a prompt that fails here leaves nothing of
 * its own in the store. A reference input is looked up in this conversation's store, so one of
 * another conversation is `not_found` and stores nothing, and it is never deleted.
 *
 * @throws ConversationsError `bad_request` when the conversation keeps no attachments.
 * @throws AttachmentError `unsupported_type`, `invalid_attachment` (too many, too large, not the
 * file it claims to be), `quota_exceeded`, `not_found`, or the signal's reason on abort.
 */
export async function ingestPromptAttachments(params: {
  live: LiveConversation;
  inputs: readonly AttachmentInput[] | undefined;
  signal?: AbortSignal | undefined;
  /**
   * Resolves once the conversation is stored (a file store keeps files only of a conversation whose
   * index it has written). Asked only when there are files to store, so a plain prompt starts
   * without a gap.
   */
  ready?: (() => Promise<void>) | undefined;
  /**
   * Told the references of the inputs that name a file already stored, in the same synchronous step
   * as the lookup that found them (and so before any later put or await), so the caller can end
   * its own claim on files this prompt now holds. Not called for a prompt that names none.
   * It may throw `not_found` (an `AttachmentError`) for a file being deleted, which fails the
   * prompt before anything is stored.
   */
  onReferenced?: ((refs: readonly AttachmentRef[]) => void) | undefined;
  /** Told the files a failed ingest could not take back, when the failure is an abort's. */
  onLeftover?: ((leftovers: readonly LeftoverFile[]) => void) | undefined;
}): Promise<StoredAttachment[]> {
  const { live, inputs, signal, ready, onReferenced, onLeftover } = params;

  if (inputs === undefined || inputs.length === 0) return [];

  const attachments = requireAttachments(live);

  refuseOverMessageLimits(inputs);

  const refused = refusedMediaTypeIn({
    inputs,
    takes: (mediaType) => attachments.types.find(mediaType) !== undefined,
  });

  if (refused !== undefined) attachments.types.require(refused);

  await ready?.();
  await refuseOverMessageBytes({ inputs, store: attachments.store, onReferenced });

  return ingestAttachments({
    types: attachments.types,
    store: attachments.store,
    inputs,
    // Read now, from the provider the next call goes to: a model switch changes the limit.
    fit: imageFitOf({ fitters: attachments.fitters, limits: live.harness.provider.nativeLimits }),
    signal,
    onLeftover,
  });
}

/**
 * Refuses a prompt whose files hold more than a message may before any is stored: the inline data
 * it declares, plus the size of each file it names, which the store knows. It is also where every
 * reference is looked up first, so `onReferenced` is called right after the last lookup, with no
 * await between: a file found here is released, so no later removal deletes it; one a removal is
 * deleting already makes `onReferenced` throw `not_found`, and one deleted before the lookup
 * finished makes the lookup fail `not_found`.
 */
async function refuseOverMessageBytes(params: {
  inputs: readonly AttachmentInput[];
  store: AttachmentStore;
  onReferenced: ((refs: readonly AttachmentRef[]) => void) | undefined;
}): Promise<void> {
  const { inputs, store, onReferenced } = params;
  const named: StoredAttachment[] = [];

  for (const input of inputs) {
    if ('attachment' in input) named.push(await recordOf({ store, ref: input.attachment }));
  }

  if (named.length > 0) onReferenced?.(named.map(({ attachment }) => attachment));

  if (inlineBytesOf(inputs) + totalBytesOf(named) > MAX_MESSAGE_ATTACHMENT_BYTES) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `The files of one message may hold at most ${MAX_MESSAGE_ATTACHMENT_BYTES} bytes together: send fewer or smaller files.`,
    });
  }
}

/**
 * Deletes `refs`, files a prompt or a queued line stored and no longer needs, except those a user
 * or tool message of the conversation already holds (a file is never taken from a message). A file
 * the store cannot delete is not fatal: the failures are returned, for the caller to report, and
 * the rest are still tried. Never rejects.
 */
export async function discardFiles(params: {
  live: LiveConversation;
  refs: readonly AttachmentRef[];
}): Promise<unknown[]> {
  const { live, refs } = params;

  if (!live.attachments || refs.length === 0) return [];

  const held = referencedRefsOf(live.conversation.messages);
  const failures: unknown[] = [];

  for (const ref of refs.filter((candidate) => !held.has(candidate))) {
    try {
      await live.attachments.store.delete(ref);
    } catch (caughtError) {
      failures.push(caughtError);
    }
  }

  return failures;
}

/**
 * The refusal of a prompt that was stopped, or whose request went away, while its files were being
 * stored: nothing was sent and nothing of it is kept. It is a refusal the sender can act on (send
 * it again), not a failure of the server; `cause` keeps the signal's reason.
 */
export function refusedByStop(cause: unknown): ConversationsError {
  return new ConversationsError({
    reason: 'bad_request',
    message:
      'The prompt was stopped while its files were being stored: nothing was sent and nothing was kept. Send it again.',
    cause,
  });
}

/**
 * The records the conversation's store holds for the files a queued line names, looked up again as
 * the line starts: a queue read back from `queue.json` is a file, and a line that names a file
 * this conversation does not have (hand-edited, or deleted since) is refused with a fixed reason
 * rather than started with a reference nothing can read.
 *
 * @throws ConversationsError `bad_request` when a file is not in this conversation's store.
 */
export async function resolveQueuedFiles(params: {
  live: LiveConversation;
  files: readonly StoredAttachment[];
}): Promise<StoredAttachment[]> {
  const { live, files } = params;

  try {
    return await ingestPromptAttachments({
      live,
      inputs: files.map(({ attachment }) => ({ attachment })),
    });
  } catch (caughtError) {
    if (!(caughtError instanceof AttachmentError)) throw caughtError;

    throw new ConversationsError({
      reason: 'bad_request',
      message:
        'This line could not start: a file it names is no longer in this conversation. Attach it again.',
      cause: caughtError,
    });
  }
}

/**
 * The lines of a queue a client edited, with what the store knows of each line's files. A client
 * names a file by its reference only: the record (size, type, facts) is read from this
 * conversation's store, never taken from what the client sent, and a reference that is not this
 * conversation's is `not_found`.
 *
 * @throws ConversationsError `bad_request` for a queue that does not fit
 * (`queuedPromptsSchema`), or a client that names files in a conversation that keeps none.
 * A line that is not one of the `current()` lines kept as it is (a new line naming a file) ends the
 * queue's claim on the files it names (`onReferenced`, as the lookup finds them): the edit that
 * adds it may be applied after another edit removed the line that stored them, and a file a line
 * of the queue names is never deleted. A kept line releases nothing, so removing it later still
 * deletes what it stored.
 *
 * @throws AttachmentError as `ingestPromptAttachments` does for a reference.
 */
export async function resolveEditedQueue(params: {
  live: LiveConversation;
  queued: readonly string[];
  queuedAttachments?: QueuedPrompts['queuedAttachments'];
  /** The lines waiting now, read as each line of the edit is resolved. */
  current?: (() => readonly QueuedEntry[]) | undefined;
  onReferenced?: ((refs: readonly AttachmentRef[]) => void) | undefined;
}): Promise<QueuedEntry[]> {
  const { live, queued, queuedAttachments, current, onReferenced } = params;
  const edit = { queued: [...queued], ...(queuedAttachments && { queuedAttachments }) };

  if (!queuedPromptsSchema.safeParse(edit).success) {
    throw new ConversationsError({
      reason: 'bad_request',
      message:
        'The queue does not fit: a line needs text or an attachment, there is one list of attachments for each line, and the queue holds a bounded number of lines and files',
    });
  }

  const resolved: QueuedEntry[] = [];
  const claimed = new Map<string, number>();

  for (const [index, text] of edit.queued.entries()) {
    const files = edit.queuedAttachments?.[index] ?? [];
    const refs = files.map(({ attachment }) => attachment);
    // Read now, not before the loop: the queue changes while earlier lines are looked up.
    const kept = keepsCurrentLine({ current: current?.() ?? [], text, refs, claimed });
    const attachments = await ingestPromptAttachments({
      live,
      inputs: refs.map((attachment) => ({ attachment })),
      ...(!kept && { onReferenced }),
    });

    resolved.push({ text, attachments });
  }

  return resolved;
}

/**
 * Refuses history a new conversation is seeded with that holds attachment references. A reference
 * names a file in one conversation's store, and a new conversation's store is empty, so a seeded
 * reference could only be a forged one: its type, size and facts would be a client's claim, read by
 * the model as a fact about a file that is not there. The files are attached again instead.
 *
 * @throws ConversationsError `bad_request` for a message that holds attachments.
 */
export function refuseSeededAttachments(messages: readonly HistoryMessage[] | undefined): void {
  const holds = messages?.some(
    (message) =>
      (message.role === 'user' || message.role === 'tool') &&
      (message.attachments?.length ?? 0) > 0,
  );

  if (!holds) return;

  throw new ConversationsError({
    reason: 'bad_request',
    message:
      'A new conversation cannot start from history that holds attachments: they belong to the conversation that stored them. Attach the files again in a prompt.',
  });
}

/** Refuses a prompt with too many attachments, or too much inline data, before decoding any. */
function refuseOverMessageLimits(inputs: readonly AttachmentInput[]): void {
  if (inputs.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message: `A message may carry at most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments; this one has ${inputs.length}.`,
    });
  }

  if (inlineBase64CharsOf(inputs) > MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS) {
    throw new AttachmentError({
      reason: 'invalid_attachment',
      message:
        'The files of one message hold too much data in all: send fewer or smaller files, or upload them first.',
    });
  }
}
