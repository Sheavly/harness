import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MAX_TAIL } from '@sheavly/protocol/subscription/subscription.constants';
import type {
  ChannelName,
  SubscribeFrame,
} from '@sheavly/protocol/subscription/subscription.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { treeSnapshotSchema } from '@sheavly/protocol/tree/tree.validator';
import type { createClient } from '../client/client.helper.js';
import { subscribeChannels } from '../client/subscribe.helper.js';
import { AnswerError, ChannelFailedError } from '../errors/client.errors.js';
import { ReplayCollector } from './attach-replay.service.js';
import type { Attached, AttachedEvent, HeardFrame, Lineage } from './attach.types.js';
import {
  earlierCursorsOf,
  foldEntry,
  heardOf,
  isOverReadBound,
  lineageOf,
  mergeReplayed,
  truncationOf,
  withoutCompletedItems,
} from './attach.utils.js';

type Client = ReturnType<typeof createClient>;

/**
 * The tree as it stands and the cursor of the tree channel it includes, from a request that asks
 * for nothing else and is left once it has it.
 */
async function readTreeSnapshot(params: {
  client: Client;
  id: ConversationId;
  signal: AbortSignal;
}): Promise<{ tree: TreeView; cursor: string }> {
  const { client, id, signal } = params;
  const frames = await subscribeChannels({
    client,
    id,
    subscriptions: [{ channel: TREE_CHANNEL_NAME, from: 'snapshot' }],
    signal,
  });

  for await (const frame of frames) {
    if (frame.type === 'end' && frame.reason === 'failed') {
      throw new ChannelFailedError({ channel: frame.channel });
    }

    if (frame.type !== 'snapshot') continue;

    const snapshot = treeSnapshotSchema.parse(frame);

    // Returning from `for await` leaves the stream, which would otherwise follow the tree for ever.
    return {
      tree: { nodes: snapshot.nodes, approvals: snapshot.approvals },
      cursor: snapshot.cursor,
    };
  }

  if (signal.aborted) throw signal.reason;

  throw new AnswerError({
    route: 'streamChannels',
    cause: 'the stream ended without the tree snapshot',
  });
}

/** The frames of `frames` that the replay still needs, read until every channel's replay is complete. */
async function collectReplay(params: {
  frames: AsyncGenerator<SubscribeFrame>;
  collector: ReplayCollector;
  signal: AbortSignal;
}): Promise<void> {
  const { frames, collector, signal } = params;

  // Pulled by hand: a `for await` that breaks closes the generator, which `live` goes on reading.
  while (!collector.complete) {
    const next = await frames.next();

    if (next.done) {
      // Only an abort ends the stream before every channel's replay is complete.
      if (signal.aborted) throw signal.reason;

      throw new AnswerError({ route: 'streamChannels', cause: 'the stream ended in the replay' });
    }

    collector.take(next.value);
  }
}

/**
 * What follows the replay: the frames held while other channels still replayed, in the order they
 * came, then the frames of the stream as they arrive, each entry with the tree around it.
 */
async function* liveEvents(params: {
  held: readonly HeardFrame[];
  frames: AsyncGenerator<SubscribeFrame>;
  tree: TreeView;
}): AsyncGenerator<AttachedEvent> {
  let { tree } = params;

  function* heardEvents(heards: Iterable<HeardFrame>): Generator<AttachedEvent> {
    for (const heard of heards) {
      if (heard.kind !== 'entry') {
        yield heard;

        continue;
      }

      const folded = foldEntry({ tree, entry: heard.entry });

      tree = folded.after;
      yield { kind: 'entry', ...folded };
    }
  }

  yield* heardEvents(params.held);

  for await (const frame of params.frames) {
    const heard = heardOf(frame);

    if (heard !== undefined) yield* heardEvents([heard]);
  }
}

/** Reads the replay of `channels` asked `from` one position, and gives the result with `live` ready. */
async function attachFrom(params: {
  client: Client;
  id: ConversationId;
  lineage: Lineage;
  from: string;
  seed: TreeView;
  settledAt?: string | undefined;
  signal: AbortSignal;
}): Promise<Attached> {
  const { client, id, lineage, from, seed, signal } = params;
  const channels: ChannelName[] = [TREE_CHANNEL_NAME, ...lineage.nodes];
  const frames = await subscribeChannels({
    client,
    id,
    subscriptions: channels.map((channel) => ({ channel, from })),
    signal,
  });
  const collector = new ReplayCollector(channels);

  try {
    await collectReplay({ frames, collector, signal });
  } catch (caughtError) {
    // Nothing reads the stream any more: leave it rather than hold the connection open.
    await frames.return(undefined);

    throw caughtError;
  }

  const { replay, tree } = mergeReplayed({
    entries: [...collector.replayed],
    tree: seed,
    settledAt: params.settledAt,
  });
  const held = withoutCompletedItems({ held: collector.held, entries: collector.replayed });

  return {
    ...truncationOf(collector.replayed),
    replay,
    tree,
    earlierMainAgents: lineage.earlier,
    earlier: earlierCursorsOf(collector.replayed),
    live: liveEvents({ held, frames, tree }),
  };
}

/**
 * Reads a running conversation from its start, in three steps and at most three requests. It asks
 * for the tree's snapshot (`from: snapshot`) to learn the main agents' lineage: every agent with no
 * parent, the one a reopen made and the earlier ones it closed `lost`. It then subscribes, in one
 * request, to the tree and to each of those agents' channels `from: start`, holds every entry
 * until the LAST channel's `replayed` marker has arrived, sorts them into the order they happened
 * (`compareEntryOrder`: no stamp first, then `order`, `at`, channel, cursor) and folds the tree
 * through them. It resolves with that `replay`, the `tree` after it and `live`: the same
 * subscription's frames from then on, one entry after another with the tree before and after it, a
 * `live` frame (an item as it happens) and the `end` of a channel, in arrival order.
 *
 * The channels' histories are read at different moments, so an entry told after its own channel's
 * marker (a sub-agent's `node_opened`, say) can be older than one replayed from another channel:
 * every entry that arrives before the last marker is sorted into the replay, whichever channel it
 * is of. The live frames and ends that arrived meanwhile come first in `live`, in arrival order,
 * except the live frames of an item that a completed `item` entry of the replay already says (its
 * `itemId`): a delta drawn after its item is complete would be stale. The frames of an item still
 * open stay. After that frames pass straight through, so nothing is repeated and nothing is
 * missing at the boundary. Within a channel, arrival order is its stamp order; across channels the
 * sort decides.
 *
 * A connection that drops resumes from each channel's cursor (`subscribeChannels`), in the replay
 * as in `live`; a marker the resumed connection sends again is not told twice, and one that had not
 * arrived is the resumed connection's. A history over what a request may read (the server refuses
 * it `bad_request`) is read again from `tail:MAX_TAIL` of the tree and each channel (a quarter as
 * many each time that is refused too, down to 1; see `attachFromSmallerTails`), the tree folded
 * from the snapshot already read: the result is `truncated`, with `notShown` the entries before the
 * tails. A tail may reach tree entries at or before the snapshot's cursor: those are replayed but
 * not folded again, so no intermediate tree shows a node the snapshot has closed as open. A conversation of more main agents than a request may name gets the newest ones;
 * `earlierMainAgents` says how many were left out.
 *
 * It throws `RefusedError` as the server refused: `not_found` for a conversation that is not
 * running (reopening it is the caller's), `cursor_out_of_range`; `ChannelFailedError` for a channel
 * that ends `failed` while any channel's replay is incomplete (before or after its own marker); `StreamLostError` for a stream it gave up reconnecting.
 * It never asks to answer approvals, reopens nothing and closes nothing. An abort in the replay
 * throws `signal.reason`; after it `live` ends quietly. `live` holds the connection open: read it
 * to its end or abort `signal`.
 */
export async function attachChannels(params: {
  client: Client;
  id: ConversationId;
  signal: AbortSignal;
}): Promise<Attached> {
  const { client, id, signal } = params;
  const snapshot = await readTreeSnapshot({ client, id, signal });
  const lineage = lineageOf(snapshot.tree);

  try {
    return await attachFrom({ client, id, lineage, from: 'start', seed: emptyTree(), signal });
  } catch (caughtError) {
    if (!isOverReadBound(caughtError)) throw caughtError;
  }

  return attachFromSmallerTails({ client, id, lineage, snapshot, signal });
}

/**
 * Reads the tails of `lineage`'s channels, the longest first, and asks again with a quarter as many
 * entries each time the server says that is still more than a request may read (a conversation of
 * large entries holds more in 1000 of them than in all the budget). The refusal of the shortest
 * tail is thrown, as is any other refusal at once.
 */
async function attachFromSmallerTails(params: {
  client: Client;
  id: ConversationId;
  lineage: Lineage;
  snapshot: { tree: TreeView; cursor: string };
  signal: AbortSignal;
}): Promise<Attached> {
  const { client, id, lineage, snapshot, signal } = params;
  let tail = MAX_TAIL;

  for (;;) {
    try {
      return await attachFrom({
        client,
        id,
        lineage,
        from: `tail:${String(tail)}`,
        seed: snapshot.tree,
        settledAt: snapshot.cursor,
        signal,
      });
    } catch (caughtError) {
      if (!isOverReadBound(caughtError) || tail <= 1) throw caughtError;
    }

    tail = Math.max(1, Math.floor(tail / 4));
  }
}
