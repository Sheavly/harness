import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import type { NodeCounterStorage } from '@sheavly/runtime/nodes/nodes.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type {
  LiveConversation,
  ResumedStorage,
  StorageOf,
  StoredChannelsProblem,
} from './conversations.types.js';
import { tellProblem, thrownName } from './conversations.utils.js';
import { ConversationKeeper } from './keeper.service.js';

/** Throws `storage_failed` for conversation `id` when `failure` is set; nothing otherwise. */
function refuseWhenStorageFailed(params: {
  id: ConversationId;
  failure: StoreError | undefined;
}): void {
  const { id, failure } = params;

  if (!failure) return;

  throw new ConversationsError({
    reason: 'storage_failed',
    message: `Conversation ${id} could not be stored (${failure.message}), so it takes no more prompts rather than carry on unrecorded`,
    cause: failure,
  });
}

/**
 * What the host asks of each live conversation's storage, by id: whether a write failed, a retry
 * of it (so a disk that has recovered does not refuse prompts for good), and a refusal with
 * `storage_failed` while it is failed. `live` throws `not_found` for a conversation that is not
 * live. Only the keeper's failure (history and index) counts: it is the one that can be retried.
 * A channel writer that failed is announced once and takes no more entries until a reopen starts
 * new writers, but the conversation goes on, since its history is kept and a channel is derived.
 * None when the host keeps nothing.
 */
export function storageHealthOf(params: {
  keepers: ReadonlyMap<ConversationId, ConversationKeeper>;
  live: (id: ConversationId) => LiveConversation;
}) {
  const { keepers, live } = params;
  const failureOf = (id: ConversationId) => {
    live(id);

    return keepers.get(id)?.failure;
  };

  return {
    // A new conversation's index is written after it starts; a file store keeps nothing for a
    // conversation whose index it has not written, attachments included.
    settled: async (id: ConversationId) => {
      await keepers.get(id)?.flush();
    },
    failed: (id: ConversationId) => failureOf(id) !== undefined,
    recover: async (id: ConversationId) => {
      if (!failureOf(id)) return;

      await keepers.get(id)?.recover();
    },
    assertHealthy: (id: ConversationId) => {
      refuseWhenStorageFailed({ id, failure: failureOf(id) });
    },
  };
}

/**
 * Publishes `storage_failed` under the conversation's main session, so the channel writers store
 * it, and tells its tree channel, where a client that follows only that learns of it. A tree
 * channel that cannot be written takes no more, so its own failure is not repeated there. It runs
 * inside the writers' failure callbacks, where a throw would surface uncaught: a publish that
 * throws (a session that is gone) is told to `onUnpublished`, which reports it without the message,
 * and the tree is still told.
 */
export function announceStorageFailure(params: {
  live: LiveConversation | undefined;
  failure: StoreError;
  onUnpublished: () => void;
}): void {
  if (!params.live) return;

  const { harness } = params.live;

  try {
    harness.sessions.publish({
      sessionId: harness.mainSession.id,
      event: { seq: 0, type: 'storage_failed', error: params.failure.message },
    });
  } catch (caughtError) {
    // What it threw may name a session or a path: only that it failed is reported.
    thrownName(caughtError);
    params.onUnpublished();
  }

  harness.treeChannel?.noteStorageFailed(params.failure.message);
}

/**
 * What `failure` is caused by, to tell one failure of a disk once though each writer wraps it in
 * its own message: the code of the error beneath it (`ENOSPC`), else that error's message, else
 * the failure's own message, which a store's own error carries unchanged to every writer.
 */
export function causeOf(failure: StoreError): string {
  const { cause } = failure;

  if (!(cause instanceof Error)) return failure.message;

  return 'code' in cause && typeof cause.code === 'string' ? cause.code : cause.message;
}

/**
 * The keeper of conversation `id` among `keepers`, made and kept on first ask; none when the host
 * keeps nothing. A failure of its writes is announced on the conversation, which is looked up in
 * `live` when it fires: the conversation may be gone by then.
 */
function keeperOf(params: {
  store: ConversationStore | undefined;
  keepers: Map<ConversationId, ConversationKeeper>;
  live: ReadonlyMap<ConversationId, LiveConversation>;
  id: ConversationId;
  onUnpublished: () => void;
}): ConversationKeeper | undefined {
  const { store, keepers, live, id, onUnpublished } = params;

  if (!store) return undefined;

  const keeper =
    keepers.get(id) ??
    new ConversationKeeper({
      store,
      id,
      onFailure: (failure) =>
        announceStorageFailure({ live: live.get(id), failure, onUnpublished }),
    });

  keepers.set(id, keeper);

  return keeper;
}

/**
 * What the app builds conversation `id` on so it is kept: its history and its channels. The
 * channels share a disk, so they fail together, each writer with a message of its own:
 * `onChannelFailure` is told each distinct cause once (`causeOf`), though every writer hits it.
 */
function storageOf(params: {
  store: ConversationStore | undefined;
  keeper: ConversationKeeper | undefined;
  id: ConversationId;
  onChannelFailure: (failure: StoreError) => void;
  /** What the stored channels left, for a reopened conversation's writers to go on from. */
  resumed?: ResumedStorage;
}): StorageOf {
  const { store, keeper, id, onChannelFailure, resumed } = params;
  const told = new Set<string>();

  if (!keeper || !store) return {};

  // A reopened conversation carries the counter its store left; a new one starts at 1.
  const counter: NodeCounterStorage = resumed ? { reopened: true, ids: resumed.ids } : {};

  return {
    storage: {
      shell: store.shell(id),
      outputs: store.outputs(id),
      attachments: store.attachments(id),
      channels: {
        // One counter for every channel of the conversation: a new one starts at 0.
        order: resumed?.order ?? new ConversationOrder(),
        log: (channel) => store.channel({ id, channel }),
        onFailure: (failure) => {
          if (told.has(causeOf(failure))) return;

          told.add(causeOf(failure));
          onChannelFailure(failure);
        },
        resumedTree: resumed?.tree,
        resumedUsage: resumed?.usage,
        resumedViews: resumed?.views,
        resumedAgents: resumed?.agents,
        ...counter,
      },
      keepHistory: (messages) => keeper.keepHistory(messages),
      keepAgentHistory: (agent) => keeper.keepAgentHistory(agent),
      logOf: ({ session, main }) => store.history({ id, session: main ? undefined : session }),
    },
  };
}

/**
 * What a host builds each conversation's keeper and storage with: both announce a failure on the
 * conversation, which is looked up in `live` when it fires (it may be gone by then), and one that
 * cannot be published is told to `onProblem` as `announce_failed`. `unpublished` is that report
 * for conversation `id`, for the announcements that already hold the conversation.
 */
export function storageBuilderOf(params: {
  store: ConversationStore | undefined;
  keepers: Map<ConversationId, ConversationKeeper>;
  live: ReadonlyMap<ConversationId, LiveConversation>;
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
}) {
  const { store, keepers, live, onProblem } = params;
  const unpublished = (id: ConversationId) => () =>
    tellProblem({ onProblem, problem: { id, kind: 'announce_failed' } });

  return {
    unpublished,
    /** The keeper of conversation `id`, made on first ask; none when the host keeps nothing. */
    keeperFor: (id: ConversationId) =>
      keeperOf({ store, keepers, live, id, onUnpublished: unpublished(id) }),
    /** What the app builds conversation `id` on, from its `keeper` and what a reopen `resumed`. */
    storageFor: (build: {
      id: ConversationId;
      keeper: ConversationKeeper | undefined;
      resumed?: ResumedStorage;
    }) =>
      storageOf({
        store,
        ...build,
        onChannelFailure: (failure) =>
          announceStorageFailure({
            live: live.get(build.id),
            failure,
            onUnpublished: unpublished(build.id),
          }),
      }),
  };
}
