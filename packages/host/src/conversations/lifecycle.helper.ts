import { now } from '@sheavly/core/clock/clock.helper';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { AgentChannelMigration } from '@sheavly/runtime/migration/agent-channel-migration.service';
import { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { LiveConversation, StoredChannelMigration } from './conversations.types.js';
import { summaryOf } from './conversations.utils.js';
import type { ConversationKeeper } from './keeper.service.js';
import { announceStorageFailure } from './storage.helper.js';

/**
 * Writes the index entry a new conversation starts with, now that its title and model exist, and
 * records the model on the main session: the first `session_model` of its stream.
 */
export function beginConversation(params: {
  id: ConversationId;
  live: LiveConversation;
  keeper: ConversationKeeper | undefined;
}): void {
  const { id, live, keeper } = params;
  const summary = summaryOf({ id, live });
  const { model, workspace, profile } = live.run.details();
  const effort = model.effort ?? 'medium';

  live.harness.sessions.setModel({
    id: live.harness.mainSession.id,
    modelId: model.id,
    effort,
  });
  keeper?.begin({
    id,
    title: summary.title,
    modelId: model.id,
    effort,
    workspace,
    profile,
    status: 'open',
    startedAt: summary.startedAt,
    updatedAt: now(),
  });
}

/**
 * Ends a conversation that is no longer live: closes it, releases what the app opened for it,
 * marks it closed in the index, and waits for every store it writes (the index and history, the
 * stream, each node's channel, the tree channel), so nothing is half written when it returns. A conversation reopened
 * after this finds all of it. Releasing can throw, and the conversation is closed and gone from the
 * live ones all the same, so the index and the stores are still marked and awaited then: a reopen
 * waits for this call (`Conversations.reopen`), and must find what the stopped conversation wrote.
 */
export async function closeLiveConversation(params: {
  live: LiveConversation;
  keeper: ConversationKeeper | undefined;
}): Promise<void> {
  const { live, keeper } = params;

  try {
    await live.conversation.close();
    await live.dispose?.();
  } finally {
    try {
      keeper?.keepIndex({ status: 'closed' });
      await keeper?.flush();
      await live.harness.sessions.flushStore();
      await live.harness.nodeChannels?.flush();
    } finally {
      // After the close, so the nodes it ended are on the tree, and whatever a flush above did: a
      // writer that is never stopped leaves a client that follows the tree waiting for ever. It
      // stops and does not close the channel: the conversation is kept, and a reopen goes on from it.
      await live.harness.conversationChannels?.stop();
    }
  }
}

/**
 * Announces, on the stream of a conversation that just became live, what went wrong with its
 * channels before there was a stream to say it on: a write that failed while it was being built,
 * and the channels a reopen could not close (`repairs`) or did not touch because a newer release
 * wrote them (`unsupported`). The channels of each kind are one announcement however many they
 * are, naming how many and, for the ones that could not be closed, the first one's reason, so a
 * conversation with thousands of damaged files does not flood its own stream on every reopen.
 * None ends a run: the stream is the record.
 */
export function announceChannelFailures(params: {
  live: LiveConversation;
  repairs: readonly { failure: StoreError }[];
  /** Channels a newer release wrote, which the reopen left as they are. */
  unsupported?: readonly string[];
  /** What moving the stored agent channels to the item form came to, told before the repairs. */
  migration?: StoredChannelMigration;
}): void {
  const { live, repairs, unsupported = [], migration } = params;
  // A disk that fails fails every writer with one message, told once; a different failure of
  // another writer (a tree channel that cannot be gone on from) is told too.
  const early = [
    live.harness.nodeChannels?.failure,
    ...(live.harness.conversationChannels?.failures ?? []),
  ].filter(
    (failure, index, all): failure is StoreError =>
      failure !== undefined &&
      all.findIndex((other) => other?.message === failure.message) === index,
  );
  const [first] = repairs;

  for (const failure of early) announceStorageFailure({ live, failure });

  if (migration) announceMigration({ live, migration });

  if (unsupported.length > 0) {
    announceStorageFailure({
      live,
      failure: new StoreError({
        reason: 'failed',
        message: `${
          unsupported.length === 1
            ? 'A stored node channel'
            : `${String(unsupported.length)} stored node channels`
        } of a form this release does not know was left as it is: a newer release wrote it`,
      }),
    });
  }

  if (!first) return;

  const many =
    repairs.length === 1
      ? 'A stored node channel'
      : `${String(repairs.length)} stored node channels`;

  announceStorageFailure({
    live,
    failure: new StoreError({
      reason: 'failed',
      message: `${many} could not be closed as lost, and reads as it was left (first: ${first.failure.message})`,
    }),
  });
}

/**
 * What a reopen does to conversation `id`'s stored channels before it has writers of its own: the
 * agent channels of the earlier form are moved to the item form, and then every node channel still
 * open is closed as lost, so it is closed in the item form. The order matters. What came of each is
 * what `announceChannelFailures` says once the conversation is live.
 */
export async function repairStoredChannels(params: {
  store: ConversationStore;
  id: ConversationId;
}): Promise<{
  migration: StoredChannelMigration;
  repairs: { channel: string; failure: StoreError }[];
  unsupported: string[];
}> {
  const migration = await migrateStoredChannels(params);
  const { failed, unsupported } = await NodeChannelWriter.closeLost({ ...params, at: now() });

  return { migration, repairs: failed, unsupported };
}

/**
 * Moves conversation `id`'s stored agent channels of the earlier form to the item form, once, as
 * the first step of reopening it, in the one process that serves it and before it has writers. A
 * error of any kind does not stop the conversation opening: it is returned to be announced (never
 * with its message), and the conversation is served with its channels as they were; a failure after
 * the first move leaves the store's marker, so the next open redoes it.
 */
async function migrateStoredChannels(params: {
  store: Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;
  id: ConversationId;
}): Promise<StoredChannelMigration> {
  try {
    const result = await new AgentChannelMigration(params).run();

    return { failure: undefined, unreadable: result.unreadable.length };
  } catch (caughtError) {
    // Whatever it was, the conversation still opens; the announcement is the record.
    return {
      failure: caughtError instanceof StoreError ? caughtError : 'unexpected',
      unreadable: 0,
    };
  }
}

/**
 * Says what the migration of the stored channels came to, once: the storage failure that stopped
 * it, naming only its reason (a store's message may hold a path), and the channels left in the
 * earlier form because they could not be read, as a count. Nothing stored is quoted.
 */
function announceMigration(params: { live: LiveConversation; migration: StoredChannelMigration }) {
  const { live, migration } = params;
  const { failure, unreadable } = migration;

  if (failure === 'unexpected') {
    announceStorageFailure({
      live,
      failure: new StoreError({
        reason: 'failed',
        message:
          'The stored channels could not be migrated, so the conversation is served in the earlier form; the next open tries again',
      }),
    });
  } else if (failure) {
    announceStorageFailure({
      live,
      failure: new StoreError({
        reason: failure.reason,
        message: `The stored node channels could not be moved to the item form (${failure.reason}), so they are read as they were; the next open tries again`,
      }),
    });
  }

  if (unreadable > 0) {
    announceStorageFailure({
      live,
      failure: new StoreError({
        reason: 'failed',
        message: `${
          unreadable === 1 ? 'A stored node channel' : `${String(unreadable)} stored node channels`
        } could not be read, so ${unreadable === 1 ? 'it was' : 'they were'} left in the earlier form`,
      }),
    });
  }
}
