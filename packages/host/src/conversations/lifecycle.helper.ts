import { now } from '@sheavly/core/clock/clock.helper';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { runEvery } from '../conversation/run-every.helper.js';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { LiveConversation, TitleSource } from './conversations.types.js';
import { summaryOf } from './conversations.utils.js';
import type { ConversationKeeper } from './keeper.service.js';
import { announceStorageFailure, causeOf } from './storage.helper.js';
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
 * marks it closed in the index, and waits for every store it writes (the index and history, each
 * node's channel, the tree channel), so nothing is half written when it returns. A conversation reopened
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
    await closeThenDispose(live);
  } finally {
    // Whatever the close did: a follower of live frames must not wait on a conversation that is gone.
    live.harness.live.close();

    try {
      keeper?.keepIndex({ status: 'closed' });
      await keeper?.flush();
      // Writes what was told, then tells the followers of every agent channel nothing more will
      // come: the main agent's channel is not closed, a reopen goes on with it.
      await live.harness.nodeChannels?.stop();
    } finally {
      // After the close, so the nodes it ended are on the tree, and whatever a flush above did: a
      // writer that is never stopped leaves a client that follows the tree waiting for ever. It
      // stops and does not close the channel: the conversation is kept, and a reopen goes on from it.
      await live.harness.conversationChannels?.stop();
    }
  }
}

/**
 * Closes the conversation and then releases what the app opened for it, the release running even
 * when the close throws: extensions must always stop. Throws the first failure; a later one is
 * dropped only because the first is already the one the caller sees.
 */
async function closeThenDispose(live: LiveConversation): Promise<void> {
  await runEvery([() => live.conversation.close(), async () => live.dispose?.()]);
}

/**
 * Announces, as `storage_failed` events of a conversation that just became live, what went wrong
 * with its channels before there was a run to say it on: a write that failed while it was being built,
 * and the channels a reopen could not close (`repairs`) or did not touch because a newer release
 * wrote them (`unsupported`). The channels of each kind are one announcement however many they
 * are, naming how many and, for the ones that could not be closed, the first one's reason, so a
 * conversation with thousands of damaged files does not flood itself on every reopen. None ends a
 * run.
 */
export function announceChannelFailures(params: {
  live: LiveConversation;
  repairs: readonly { failure: StoreError }[];
  /** Channels a newer release wrote, which the reopen left as they are. */
  unsupported?: readonly string[];
  /** Told when an announcement could not be published, so the app can log that it happened. */
  onUnpublished: () => void;
}): void {
  const { live, repairs, unsupported = [], onUnpublished } = params;
  const announce = (failure: StoreError) =>
    announceStorageFailure({ live, failure, onUnpublished });
  // A disk that fails fails every writer, each with a message of its own, told once; a different
  // failure of another writer (a tree channel that cannot be gone on from) is told too.
  const early = [
    live.harness.nodeChannels?.failure,
    ...(live.harness.conversationChannels?.failures ?? []),
  ].filter(
    (failure, index, all): failure is StoreError =>
      failure !== undefined &&
      all.findIndex((other) => other && causeOf(other) === causeOf(failure)) === index,
  );
  const [first] = repairs;

  for (const failure of early) announce(failure);

  if (unsupported.length > 0) {
    announce(
      new StoreError({
        reason: 'failed',
        message: `${
          unsupported.length === 1
            ? 'A stored node channel'
            : `${String(unsupported.length)} stored node channels`
        } of a form this release does not know was left as it is: a newer release wrote it`,
      }),
    );
  }

  if (!first) return;

  const many =
    repairs.length === 1
      ? 'A stored node channel'
      : `${String(repairs.length)} stored node channels`;

  announce(
    new StoreError({
      reason: 'failed',
      message: `${many} could not be closed as lost, and reads as it was left (first: ${first.failure.message})`,
    }),
  );
}

/**
 * Closes, as lost, every node channel of conversation `id` still open in the store, except the
 * channels in `keep`, the agents the conversation goes on with. Call it once `keep` is final,
 * since a channel not kept is closed for good. What came of each is what `announceChannelFailures` says once the conversation
 * is live.
 */
export async function closeLostStoredChannels(params: {
  store: ConversationStore;
  id: ConversationId;
  /** The conversation's write order, which stamps the `closed` entries the repair adds. */
  order: ConversationOrder;
  /** The channels not to close: the agents the conversation goes on with. */
  keep: ReadonlySet<string>;
}): Promise<{
  repairs: { channel: string; failure: StoreError }[];
  unsupported: string[];
}> {
  const { failed, unsupported } = await NodeChannelWriter.closeLost({
    ...params,
    at: now(),
  });

  return { repairs: failed, unsupported };
}
