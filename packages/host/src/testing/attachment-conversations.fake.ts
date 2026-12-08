import type {
  AttachmentStore,
  AttachmentType,
  RunAttachments,
} from '@sheavly/core/attachment/attachment.types';
import type { AttachmentFitters } from '@sheavly/core/attachment/attachment-fitters.service';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { NativeLimits } from '@sheavly/core/provider/provider.types';
import { imageAttachmentType } from '@sheavly/core/attachment/image-attachment.utils';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import type { StreamEvent } from '@sheavly/core/message/message.types';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { streamAgent } from '@sheavly/loop/stream-agent/stream-agent.helper';
import type {
  AttachmentInput,
  InlineAttachment,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { createConversation } from '../conversation/conversation.helper.js';
import { Conversations } from '../conversations/conversations.service.js';
import type { PromptFailure } from '../conversations/conversations.types.js';
import { createHarness } from '../host/host.helper.js';
import { PIXEL_PNG_BASE64 } from './attachment-conversations.constants.js';
import { NO_SKILLS } from './held-conversations.fake.js';
import { twoModelRun } from './run.fake.js';
import { harnessStorageOptions } from './storage-options.fake.js';

/** Test-only: an inline PNG attachment named `name` (the pixel). */
export function pngInput(name = 'pixel.png'): InlineAttachment {
  return { mediaType: 'image/png', name, data: PIXEL_PNG_BASE64 };
}

/** A model reply that says `ok` once `gate` (when given) has opened. */
async function* heldReply(gate: Promise<undefined> | undefined): AsyncGenerator<StreamEvent> {
  await gate;
  yield { type: 'text_delta', text: 'ok' };
  yield { type: 'done', stopReason: 'end_turn' };
}

/**
 * Test-only: starts a conversation on `made`, sends it `text` with `attachments`, waits for its run
 * to end, and returns its id.
 */
export async function startPrompted(params: {
  made: { conversations: Conversations };
  text: string;
  attachments: AttachmentInput[];
}): Promise<ConversationId> {
  const { conversations } = params.made;
  const id = await conversations.start();

  await conversations.submit({
    id,
    prompt: { text: params.text, attachments: params.attachments },
  });
  await until(() => conversations.get(id).conversation.state === 'idle');

  return id;
}

/** Test-only: the attachments the user message `message` holds; none for another message. */
export function userAttachments(message: HistoryMessage | undefined): StoredAttachment[] {
  return message?.role === 'user' ? (message.attachments ?? []) : [];
}

/** Test-only: the first attachment of the user message `message`; throws when it holds none. */
export function firstRef(message: HistoryMessage | undefined): StoredAttachment {
  const [first] = userAttachments(message);

  if (!first) throw new Error('The message holds no attachment');

  return first;
}

/** Test-only: a reference nobody stored, as a client that forges one sends it. */
export function forgedInput(): AttachmentInput {
  return { attachment: attachmentRefSchema.parse(crypto.randomUUID()) };
}

/** Test-only: `kept` as a store, with the methods in `change` replaced: one that fails or notices a call. */
function storeLike(kept: MemoryAttachments, change: Partial<AttachmentStore>): AttachmentStore {
  return {
    put: (params) => kept.put(params),
    info: (ref) => kept.info(ref),
    read: (ref) => kept.read(ref),
    delete: (ref) => kept.delete(ref),
    ...change,
  };
}

/** Test-only: `kept` as a store that runs `after` each time a put has stored its file. */
export function storeAfterPut(
  kept: MemoryAttachments,
  after: () => Promise<void> | void,
): AttachmentStore {
  return storeLike(kept, {
    put: async (params) => {
      const stored = await kept.put(params);

      await after();

      return stored;
    },
  });
}

/** Test-only: the `index`th file of the last queued line of a `submit` answer; throws when none. */
export function queuedFile(params: {
  answer: { queuedAttachments?: StoredAttachment[][] | undefined };
  index?: number;
}): StoredAttachment {
  const file = params.answer.queuedAttachments?.at(-1)?.[params.index ?? 0];

  if (!file) throw new Error('The answer holds no such queued attachment');

  return file;
}

/** Test-only: a conversation on `Conversations`, as `runningAttachments` returns one. */
type MadeConversation = { conversations: Conversations; id: ConversationId };

/** Test-only: sends `text` with `attachments` (one fresh pixel unless told otherwise) with `submit`. */
export const queueLine = (
  made: MadeConversation,
  text: string,
  attachments: AttachmentInput[] = [pngInput()],
) => made.conversations.submit({ id: made.id, prompt: { text, attachments } });

/** Test-only: replaces the queue with these lines, each with the files it names. */
export const setLines = (made: MadeConversation, lines: [string, StoredAttachment[]][]) =>
  made.conversations.setQueue({
    id: made.id,
    queued: lines.map(([text]) => text),
    queuedAttachments: lines.map(([, files]) => files),
  });

/** What `attachmentConversations` is given. */
type AttachmentParams = {
  /** Kept like a backend keeps: the conversation's attachments are `store.attachments(id)`. */
  store?: ConversationStore;
  /** Types the run takes besides images, as an extension would contribute them. */
  types?: readonly AttachmentType[];
  /** Model calls (1-based) that wait until `release(n)`. */
  held?: number[];
  /** What makes an image past the model's limit fit, as an extension would contribute it. */
  fitters?: AttachmentFitters;
  /** What the model's API refuses of an image; read live, so a test may switch it. */
  limits?: () => NativeLimits | undefined;
  /** A conversation built without attachments, as an app that keeps none builds one. */
  without?: boolean;
  /** Told when a prompt the conversation ran itself fails. */
  onPromptFailure?: (failure: PromptFailure) => void;
  /** The attachments of each conversation built, given the one the host would keep. */
  storeFor?: (params: {
    id: ConversationId;
    kept: RunAttachments['store'];
  }) => RunAttachments['store'];
};

/**
 * Test-only: `Conversations` whose runs keep attachments as a backend's do: one `AttachmentTypes`
 * (images and `types`) for the harness, and each conversation's own store (the kept store's when
 * there is one, else memory). The model answers `ok`; `sent` is the messages of each model call and
 * `prompts` the text of the last user message of each.
 */
export function attachmentConversations(params: AttachmentParams = {}) {
  const gates = new Map((params.held ?? []).map((n) => [n, Promise.withResolvers<undefined>()]));
  const types = new AttachmentTypes([imageAttachmentType(), ...(params.types ?? [])]);
  const sent: ProviderMessage[][] = [];
  const prompts: string[] = [];
  const runs = new Map<ConversationId, RunAttachments>();
  const conversations = new Conversations({
    // Kept by default: the queue's notices are told on the conversation's tree channel.
    store: params.store ?? new MemoryConversationStore(),
    ...(params.onPromptFailure && { onPromptFailure: params.onPromptFailure }),
    create: async ({ id, storage, messages }) => {
      const harness = createHarness({
        title: 'Chat',
        provider: {
          get nativeLimits() {
            return params.limits?.();
          },
          stream: (request) => {
            sent.push(request.messages);
            prompts.push(request.messages.findLast((m) => m.role === 'user')?.content ?? '');

            return heldReply(gates.get(prompts.length)?.promise);
          },
        },
        ...harnessStorageOptions(storage),
      });
      const kept = storage?.attachments ?? new MemoryAttachments();
      const attachments: RunAttachments = {
        types,
        store: params.storeFor?.({ id, kept }) ?? kept,
        ...(params.fitters && { fitters: params.fitters }),
      };

      runs.set(id, attachments);

      return {
        harness,
        ...(!params.without && { attachments }),
        conversation: createConversation({
          harness,
          run: streamAgent,
          tools: [],
          messages: messages ?? [],
          ...(!params.without && { attachments }),
          ...(storage && {
            keepHistory: storage.keepHistory,
            resumed: storage.resume !== undefined,
          }),
        }),
        skills: NO_SKILLS,
        run: twoModelRun(),
      };
    },
  });

  return {
    conversations,
    sent,
    prompts,
    types,
    /** The attachments the host was given for conversation `id`. */
    attachmentsOf: (id: ConversationId) => runs.get(id),
    release: (n: number) => gates.get(n)?.resolve(undefined),
  };
}

/**
 * Test-only: `attachmentConversations` with a conversation started and its first prompt held at
 * its model call, so later lines wait in its queue until `release(1)`.
 */
export async function runningAttachments(params: AttachmentParams = {}) {
  const made = attachmentConversations({ ...params, held: [1] });
  const id = await made.conversations.start();

  await made.conversations.submit({ id, prompt: { text: 'first' } });
  await until(() => made.prompts.length === 1);

  return { ...made, id };
}
