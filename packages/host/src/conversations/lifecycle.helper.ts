import { now } from '@sheavly/core/clock/clock.helper';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { AgentChannelMigration } from '@sheavly/runtime/migration/agent-channel-migration.service';
import type { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type {
  LiveConversation,
  PreChannelFailureReason,
  StoredChannelMigration,
  StoredChannelsProblem,
  TitleSource,
} from './conversations.types.js';
import {
  migrationFailure,
  migrationOutcome,
  summaryOf,
  thrownName,
} from './conversations.utils.js';
import type { ConversationKeeper } from './keeper.service.js';
import { announceStorageFailure } from './storage.helper.js';
import { titleSessionFromHistory } from './titling.helper.js';

/** The `store` a reopen of conversation `id` reads; `not_found` when the host keeps none. */
export function requireStore(params: {
  store: ConversationStore | undefined;
  id: ConversationId;
}): ConversationStore {
  if (params.store) return params.store;

  throw new ConversationsError({
    reason: 'not_found',
    message: `No stored conversation ${params.id}: this host keeps none`,
  });
}

/** The conversation `id` among `live`, or a `not_found` error. */
export function requireLive(params: {
  live: ReadonlyMap<ConversationId, LiveConversation>;
  id: ConversationId;
}): LiveConversation {
  const found = params.live.get(params.id);

  if (found) return found;

  throw new ConversationsError({
    reason: 'not_found',
    message: `No conversation ${params.id}: it was closed, or never started`,
  });
}

/**
 * Writes the index entry a new conversation starts with, now that its title and model exist, and
 * records the model on the main session: the first `session_model` of its stream. A conversation
 * that starts from `messages` is titled from the first user message among them, so its entry
 * starts with that title. Returns the title's source: `prompt` when the seed gave one, else
 * `default`, for its first prompt to title.
 */
export function beginConversation(params: {
  id: ConversationId;
  live: LiveConversation;
  keeper: ConversationKeeper | undefined;
  messages?: readonly HistoryMessage[] | undefined;
}): { titleSource: TitleSource } {
  const { id, live, keeper, messages = [] } = params;
  const title = titleSessionFromHistory({ live, messages });

  const summary = summaryOf({ id, live });
  const { model, workspace, profile } = live.run.details();
  const effort = model.effort ?? 'medium';
  const titleSource = title === undefined ? 'default' : 'prompt';

  live.harness.sessions.setModel({
    id: live.harness.mainSession.id,
    modelId: model.id,
    effort,
  });
  keeper?.begin({
    id,
    title: summary.title,
    titleSource,
    modelId: model.id,
    effort,
    workspace,
    profile,
    status: 'open',
    startedAt: summary.startedAt,
    updatedAt: now(),
  });

  return { titleSource };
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
  /** Why the channels of a conversation stored before the channel layout could not be built, told first. */
  preChannelFailure?: PreChannelFailureReason | undefined;
}): void {
  const { live, repairs, unsupported = [], migration, preChannelFailure } = params;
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

  if (preChannelFailure) {
    announceStorageFailure({
      live,
      failure: new StoreError({
        reason: 'failed',
        message: `The conversation was stored before the channel layout and could not be migrated (${preChannelFailure}), so it is served as it was, without its transcript, and it is not tried again unless its channels folder is removed`,
      }),
    });
  }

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
  /** The conversation's write order, which stamps the `closed` entries the repair adds. */
  order: ConversationOrder;
  onProblem?: ((problem: StoredChannelsProblem) => void) | undefined;
}): Promise<{
  migration: StoredChannelMigration;
  repairs: { channel: string; failure: StoreError }[];
  unsupported: string[];
}> {
  const { store, id, order } = params;
  const migration = await migrateStoredChannels(params);
  const { failed, unsupported } = await NodeChannelWriter.closeLost({
    store,
    id,
    at: now(),
    order,
  });

  return { migration, repairs: failed, unsupported };
}

/**
 * Moves conversation `id`'s stored agent channels of the earlier form to the item form, once, as
 * the first step of reopening it, in the one process that serves it and before it has writers. A
 * error of any kind does not stop the conversation opening: it is returned to be announced (never
 * with its message), and the conversation is served with its channels as they were; a failure after
 * the first move leaves the store's marker, so the next open redoes it.
 *
 * What it found is also told to `onProblem`, for the app's log: only ids, counts and a store's
 * reason or an error's name. A failure that retrying cannot cure (an invalid log, a bug) is kept with
 * the conversation, so an open that finds every channel as it was does not try again, and says only
 * that it did not; any other (a quota, a failed disk) is not kept, and the next open tries again.
 */
async function migrateStoredChannels(params: {
  store: Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;
  id: ConversationId;
  onProblem?: ((problem: StoredChannelsProblem) => void) | undefined;
}): Promise<StoredChannelMigration> {
  const { store, id, onProblem } = params;
  const migration = new AgentChannelMigration({ store, id });

  try {
    const result = await migration.run();
    const { problems, announce } = migrationOutcome({ id, result });

    for (const problem of problems) tellProblem({ onProblem, problem });

    return { failure: undefined, recorded: false, unreadable: announce };
  } catch (caughtError) {
    // Whatever it was, the conversation still opens; the announcement is the record.
    const { failure, reason, recorded } = migrationFailure(caughtError);

    if (recorded) await keepFailure({ migration, reason });

    tellProblem({ onProblem, problem: { id, kind: 'migration_failed', error: reason, recorded } });

    return { failure, recorded, unreadable: 0 };
  }
}

/**
 * Keeps that the migration failed in a way no retry cures, so the next open need not try it again
 * while nothing changed. A hint: whatever goes wrong keeping it, of any kind, does not stop the
 * reopen, which is already handling the failure it keeps.
 */
async function keepFailure(params: {
  migration: AgentChannelMigration;
  reason: string;
}): Promise<void> {
  try {
    await params.migration.keepFailure(params.reason);
  } catch (caughtError) {
    // The record is a hint and the reopen must go on, so everything thrown is let go, a value that
    // is no error included; the failure it was keeping is announced all the same.
    thrownName(caughtError);
  }
}

/**
 * Tells the app a problem. A callback that throws must not stop the reopen, which it only
 * reports on: whatever it throws is dropped, there being no one above to tell.
 */
export function tellProblem(params: {
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
  problem: StoredChannelsProblem;
}): void {
  try {
    params.onProblem?.(params.problem);
  } catch (caughtError) {
    // The app's own callback failed (it is its logger, or a test's): nothing of ours depends on it,
    // and what it threw may be anything, a string included.
    thrownName(caughtError);
  }
}

/**
 * Says what the migration of the stored channels came to, once: the storage failure that stopped
 * it, naming only its reason (a store's message may hold a path), and the channels left in the
 * earlier form because they could not be read, as a count. Nothing stored is quoted. A migration
 * that fails again with every channel as it was is not told again.
 */
function announceMigration(params: { live: LiveConversation; migration: StoredChannelMigration }) {
  const { live, migration } = params;
  const { failure, recorded, unreadable } = migration;
  // A failure that was kept is not tried again until a channel changes; one that was not is.
  const retry = recorded ? 'it is tried again when a channel changes' : 'the next open tries again';

  if (failure === 'unexpected') {
    announceStorageFailure({
      live,
      failure: new StoreError({
        reason: 'failed',
        message: `The stored channels could not be migrated, so the conversation is served in the earlier form; ${retry}`,
      }),
    });
  } else if (failure) {
    announceStorageFailure({
      live,
      failure: new StoreError({
        reason: failure.reason,
        message: `The stored node channels could not be moved to the item form (${failure.reason}), so they are read as they were; ${retry}`,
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
