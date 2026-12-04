import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import type { createClient } from '@sheavly/client/client/client.helper';
import { subscribeChannels } from '@sheavly/client/client/subscribe.helper';
import { ChannelFailedError, RefusedError } from '@sheavly/client/errors/client.errors';
import { followNode } from '@sheavly/client/nodes/follow-node.helper';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MAX_TAIL, MAX_TAIL_BYTES } from '@sheavly/protocol/subscription/subscription.constants';
import type { LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { treeChannelEntrySchema, treeSnapshotSchema } from '@sheavly/protocol/tree/tree.validator';
import { CAPTURE_NODE_CONNECTIONS } from './client.constants.js';
import type { CapturedChannels } from './client.types.js';
import { ConnectionSlots } from './connection-slots.service.js';

type Client = ReturnType<typeof createClient>;
type NodeInfo = TreeView['nodes'][number];

/** Where and how to follow one node's channel, and who hears what it says. */
type NodeFollow = {
  client: Client;
  id: ConversationId;
  node: NodeInfo;
  onEntry: (entry: AttachedSource) => void;
  onLive: ((frame: LiveFrame) => void) | undefined;
  /** Told when the channel could only be followed from its tail. */
  onTail: (node: string) => void;
  signal: AbortSignal;
};

/** One node's follower: whether it holds a connection yet, and what ends when it is over. */
type Follower = { started: boolean; begun: Promise<void>; work: Promise<void> };

/**
 * Tells `onEntry` of every entry of `node`'s channel, from its start to its `closed`. A channel
 * that is more than one request may read from its start (`bad_request`: a command's output past
 * the read bound) is followed from its tail instead, which is the end of the output and not all of
 * it: `onTail` says so.
 */
async function followChannel(params: NodeFollow): Promise<void> {
  const { client, id, node, onEntry, onLive, onTail, signal } = params;
  const open = (from: string) =>
    followNode({ client, id, node: node.id, from, ...(onLive && { onLive }), signal });
  let entries;

  try {
    entries = await open('start');
  } catch (caughtError) {
    if (!(caughtError instanceof RefusedError && caughtError.code === 'bad_request')) {
      throw caughtError;
    }

    entries = await open(`tail:${String(node.kind === 'agent' ? MAX_TAIL : MAX_TAIL_BYTES)}`);
    onTail(node.id);
  }

  for await (const entry of entries) onEntry(entry);
}

/**
 * Follows conversation `id` through channel subscriptions and tells `onEntry` of every entry as
 * it arrives: the tree channel's from its start, and the channel of each node the tree names
 * (agents, commands, services, an extension's), each from its start, opened when the tree tells
 * of the node. A node the tree already holds when it is read (a snapshot, as a server that does
 * not replay the tree sends first) is followed too. Entries of one channel come in its order;
 * between channels the order is the one they arrived in. `onLive`, if given, hears what an item
 * says as it happens (a message's text growing), which no channel stores.
 *
 * Resolves once the server has accepted the tree's subscription, so a prompt sent after it is
 * seen from its first entry (and anything before is replayed anyway). `ended` resolves when
 * `signal` aborts or the tree ends `completed`, and rejects with what a channel failed with
 * (`ChannelFailedError`, a refusal, a stream lost) or with what a listener throws; a failure
 * stops every channel. `settled` resolves `true` once every node the tree has seen close has
 * delivered its last entry and every node has been followed from its start, `false` when `settle`
 * aborts first: the last entries of a sub-agent or a command can arrive after the tree says it
 * ended, and a reader that stops now would lose them. `tailed` names the channels that could only
 * be followed from their tail.
 *
 * At most `CAPTURE_NODE_CONNECTIONS` node channels are followed at once, since a conversation
 * serves a bounded number of subscriptions and refuses the first connection past it: a node past
 * the limit is followed, from its start, as another node's channel closes.
 */
export async function captureChannels(params: {
  client: Client;
  id: ConversationId;
  onEntry: (entry: AttachedSource) => void;
  onLive?: (frame: LiveFrame) => void;
  signal: AbortSignal;
}): Promise<CapturedChannels> {
  const { client, id, onEntry, onLive, signal } = params;
  const stop = new AbortController();
  const both = AbortSignal.any([signal, stop.signal]);
  const ended = Promise.withResolvers<undefined>();
  // Each follower's work settles when it has ended, failed or not: a failure is `fail`'s.
  const followers = new Map<string, Follower>();
  const closed = new Set<string>();
  const tailed = new Set<string>();
  const slots = new ConnectionSlots(CAPTURE_NODE_CONNECTIONS);
  const fail = (caughtError: unknown) => {
    // The caller leaving is not a failure, and leaves nothing to report.
    if (!signal.aborted) ended.reject(caughtError);

    stop.abort();
  };
  const follow = (node: NodeInfo) => {
    if (followers.has(node.id)) return;

    const begun = Promise.withResolvers<undefined>();
    const follower: Follower = { started: false, begun: begun.promise, work: Promise.resolve() };

    follower.work = (async () => {
      const held = await slots.take(both);

      follower.started = held;
      begun.resolve(undefined);

      if (!held) return;

      try {
        await followChannel({
          client,
          id,
          node,
          onEntry,
          onLive,
          onTail: (name) => tailed.add(name),
          signal: both,
        });
      } finally {
        slots.release();
      }
    })().catch(fail);
    followers.set(node.id, follower);
  };

  both.addEventListener('abort', () => ended.resolve(undefined), { once: true });

  const frames = await subscribeChannels({
    client,
    id,
    subscriptions: [{ channel: TREE_CHANNEL_NAME, from: 'start' }],
    signal: both,
  });

  void (async () => {
    for await (const frame of frames) {
      if (frame.type === 'end' && frame.reason === 'failed') {
        throw new ChannelFailedError({ channel: frame.channel });
      }

      const snapshot = treeSnapshotSchema.safeParse(frame);

      if (snapshot.success) snapshot.data.nodes.forEach(follow);

      const entry = treeChannelEntrySchema.safeParse(frame);

      if (!entry.success) continue;

      onEntry(entry.data);

      if (entry.data.type === 'node_opened') follow(entry.data.node);

      if (entry.data.type === 'node_closed') closed.add(entry.data.node.id);
    }

    stop.abort();
  })().catch(fail);

  return {
    ended: ended.promise,
    settled: (settle) => settleFollowers({ followers, closed, stopped: both, settle }),
    tailed: () => [...tailed],
  };
}

/**
 * Waits until every follower holds a connection and every node in `closed` has delivered its last
 * entry: `true`, or `false` when `settle` aborts first or the capture stopped with some left.
 * Followers and `closed` grow while it waits, so it looks again after each wait.
 */
async function settleFollowers(params: {
  followers: ReadonlyMap<string, Follower>;
  closed: ReadonlySet<string>;
  stopped: AbortSignal;
  settle: AbortSignal;
}): Promise<boolean> {
  const { followers, closed, stopped, settle } = params;
  const aborted = new Promise<false>((resolve) =>
    settle.addEventListener('abort', () => resolve(false), { once: true }),
  );
  const waited = new Set<string>();
  // A node is unfinished until it holds a connection, and, once the tree saw it close, until its
  // channel has delivered its last entry.
  const unfinished = ([node, follower]: [string, Follower]) =>
    !follower.started || (closed.has(node) && !waited.has(node));

  for (;;) {
    const pending = [...followers].filter(unfinished);

    if (pending.length === 0) return true;

    if (settle.aborted || stopped.aborted) return false;

    for (const [node, follower] of pending) {
      // Read before waiting: a follower that gets its connection while waited for is not over.
      const connected = follower.started;

      if (!(await Promise.race([reached(follower), aborted]))) return false;

      if (connected) waited.add(node);
    }
  }
}

/** Resolves when `follower` holds a connection, or, if it already does, when it is over. */
async function reached(follower: Follower): Promise<true> {
  await (follower.started ? follower.work : follower.begun);

  return true;
}
