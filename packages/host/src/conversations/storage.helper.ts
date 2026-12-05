import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import type { NodeCounterStorage } from '@sheavly/runtime/nodes/nodes.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { LiveConversation, ResumedStorage, StorageOf } from './conversations.types.js';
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
 * `storage_failed` while one is failed. `live` throws `not_found` for a conversation that is not
 * live; the failure is its keeper's or its sessions', and none when the host keeps nothing.
 */
export function storageHealthOf(params: {
  keepers: ReadonlyMap<ConversationId, ConversationKeeper>;
  live: (id: ConversationId) => LiveConversation;
}) {
  const { keepers, live } = params;
  const failureOf = (id: ConversationId) =>
    keepers.get(id)?.failure ?? live(id).harness.sessions.storageFailure;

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
      await live(id).harness.sessions.recoverStore();
    },
    assertHealthy: (id: ConversationId) => {
      refuseWhenStorageFailed({ id, failure: failureOf(id) });
    },
  };
}

/**
 * Puts `storage_failed` on the conversation's stream, under its main session, and on its tree
 * channel, where a client that follows only that learns of it. A tree channel that cannot be
 * written takes no more, so its own failure is not repeated there.
 */
export function announceStorageFailure(params: {
  live: LiveConversation | undefined;
  failure: StoreError;
}): void {
  if (!params.live) return;

  const { harness } = params.live;

  harness.sessions.publish({
    sessionId: harness.mainSession.id,
    event: { seq: 0, type: 'storage_failed', error: params.failure.message },
  });
  harness.treeChannel?.noteStorageFailed(params.failure.message);
}

/**
 * The keeper of conversation `id` among `keepers`, made and kept on first ask; none when the host
 * keeps nothing. A failure of its writes is announced on the conversation's stream, which is looked
 * up in `live` when it fires: the conversation may be gone by then.
 */
export function keeperOf(params: {
  store: ConversationStore | undefined;
  keepers: Map<ConversationId, ConversationKeeper>;
  live: ReadonlyMap<ConversationId, LiveConversation>;
  id: ConversationId;
}): ConversationKeeper | undefined {
  const { store, keepers, live, id } = params;

  if (!store) return undefined;

  const keeper =
    keepers.get(id) ??
    new ConversationKeeper({
      store,
      id,
      onFailure: (failure) => announceStorageFailure({ live: live.get(id), failure }),
    });

  keepers.set(id, keeper);

  return keeper;
}

/**
 * What the app builds conversation `id` on so it is kept: its stream's store, its history and its
 * channels. The channels share a disk, so they fail together with one message: `onChannelFailure`
 * is told each distinct failure once, though every writer hits it.
 */
export function storageOf(params: {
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
      entries: store.entries(id),
      shell: store.shell(id),
      outputs: store.outputs(id),
      attachments: store.attachments(id),
      channels: {
        // One counter for every channel of the conversation: a new one starts at 0.
        order: resumed?.order ?? new ConversationOrder(),
        log: (channel) => store.channel({ id, channel }),
        onFailure: (failure) => {
          if (told.has(failure.message)) return;

          told.add(failure.message);
          onChannelFailure(failure);
        },
        resumedTree: resumed?.tree,
        resumedUsage: resumed?.usage,
        resumedViews: resumed?.views,
        ...counter,
      },
      keepHistory: (messages) => keeper.keepHistory(messages),
      keepAgentHistory: (agent) => keeper.keepAgentHistory(agent),
      logOf: ({ session, main }) => store.history({ id, session: main ? undefined : session }),
    },
  };
}
