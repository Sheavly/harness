import type { createClient } from '@sheavly/client/client/client.helper';
import { AnswerError, RefusedError } from '@sheavly/client/errors/client.errors';
import { followNode } from '@sheavly/client/nodes/follow-node.helper';
import type { NodeChannelEntry } from '@sheavly/client/nodes/nodes.types';
import type { WatchedTree } from '@sheavly/client/tree/tree.types';
import { watchTree } from '@sheavly/client/tree/watch-tree.helper';
import { watchNodeUsage } from '@sheavly/client/usage/watch-node-usage.helper';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import {
  agentCardsOf,
  itemOfAgentEntry,
  itemOfLiveFrame,
  itemsOfTreeEntry,
  parentIndexOf,
} from '../transcript/transcript.utils.js';
import { FollowNotRunningError } from '../errors/follow.errors.js';
import { describeFailure } from '../render/terminal-text.utils.js';
import type { FollowFeedHandlers, FollowTarget } from './follow.types.js';
import type { FollowSession } from './follow-session.service.js';
import { followedAgentOf, followedItemOf, subAgentIn } from './follow-target.utils.js';

/** A conversation the backend does not hold live is not running: the follower never opens one. */
function asFollowFailure(params: { caughtError: unknown; target: FollowTarget }): unknown {
  const { caughtError, target } = params;

  if (caughtError instanceof RefusedError && caughtError.code === 'not_found') {
    return new FollowNotRunningError({ conversation: target.conversation });
  }

  return caughtError;
}

/**
 * Opens the conversation's tree and answers the tree as the snapshot gave it, with what follows
 * told on: a card of a sub-agent below the followed one is heard, and a change of the tree is told
 * to `onChange`. The followed agent is found in the snapshot only after this answers, so what the
 * entries tell before then is held by the session's own placer, never drawn out of order.
 */
async function openTree(params: {
  client: ReturnType<typeof createClient>;
  target: FollowTarget;
  session: FollowSession;
  onChange: (tree: TreeView) => void;
  signal: AbortSignal;
}): Promise<{ snapshot: TreeView; watched: WatchedTree }> {
  const { client, target, session, onChange, signal } = params;
  const first = Promise.withResolvers<TreeView>();
  let seen = false;
  const watched = await watchTree({
    client,
    id: target.conversation,
    signal,
    onEntry: (told) => {
      // The snapshot comes first: an entry before one means the snapshot was refused as off the contract.
      if (!seen) {
        throw new AnswerError({
          route: 'streamChannels',
          cause: 'the tree channel sent an entry before a snapshot it could use',
        });
      }

      // One index for the tree this entry leaves, shared by every card it tells of.
      const parents = parentIndexOf(told.after);

      for (const item of itemsOfTreeEntry(told)) {
        const mine = followedItemOf({ item, tree: told.after, followed: target.node, parents });

        if (mine) session.hear(mine);
      }
    },
    onChange: (view) => {
      if (seen) {
        onChange(view);

        return;
      }

      seen = true;
      first.resolve(view);
    },
  });

  // A tree that ends before its snapshot has nothing to follow in.
  watched.ended.then(
    () => first.reject(new FollowNotRunningError({ conversation: target.conversation })),
    (caughtError: unknown) => first.reject(caughtError),
  );

  return { snapshot: await first.promise, watched };
}

/** Tells the session of each entry of the agent's channel, to its `closed`, or that the feed was lost. */
async function tellEntries(params: {
  entries: AsyncGenerator<NodeChannelEntry>;
  session: FollowSession;
  signal: AbortSignal;
}): Promise<void> {
  const { entries, session, signal } = params;

  try {
    for await (const entry of entries) {
      // Frames buffered before a leave must not reach a screen that was stopped.
      if (signal.aborted) break;

      const item = itemOfAgentEntry(entry);

      if (item) session.hear(item);

      // A node's `closed` entry has a state, the conversation's does not. The end is told as soon
      // as it is read, so a feed that fails after it cannot be a loss.
      if (entry.type === 'closed' && 'state' in entry) {
        session.ended(entry.state);

        return;
      }
    }
  } catch (caughtError) {
    if (!signal.aborted) session.lostFeed(describeFailure(caughtError));

    return;
  }

  if (signal.aborted) return;

  // The channel ended without a `closed` of the node.
  session.lostFeed('the channel ended before the agent did');
}

/**
 * Follows one sub-agent of a running conversation, read-only: finds it in the tree, then replays
 * its channel from the start and goes on with it as it happens, while the tree and its usage
 * record keep its state and figures. It reads: it opens the tree, the usage and the agent's
 * channels, never claims approvals (`approvals` is not set) and sends nothing else.
 *
 * Throws `FollowNotRunningError` for a conversation the backend does not hold live (stored,
 * closed or unknown), and `FollowNodeError` for a node that is not a sub-agent of it; both before
 * anything is drawn. Resolves once the agent's channel is open; `ended` settles when the agent's
 * channel is over (its `closed`, or lost: the session says which), and never rejects. The tree
 * and the usage go on until `signal` aborts: an agent that ended is still on the screen.
 */
export async function followSubAgent(params: {
  client: ReturnType<typeof createClient>;
  target: FollowTarget;
  handlers: FollowFeedHandlers;
  signal: AbortSignal;
}): Promise<{ ended: Promise<void> }> {
  const { client, target, handlers, signal } = params;
  const { session, onNode, onTrouble } = handlers;
  const { node, conversation } = target;
  // Aborted when starting fails, so what did start is not left open.
  const stop = new AbortController();
  const both = AbortSignal.any([signal, stop.signal]);

  try {
    const { snapshot, watched } = await openTree({
      client,
      target,
      session,
      signal: both,
      onChange: (view) => {
        const current = subAgentIn({ tree: view, node });

        if (current) onNode(current);
      },
    });

    void watched.ended.catch((caughtError: unknown) =>
      onTrouble(`✗ lost the tree: ${describeFailure(caughtError)}`),
    );
    onNode(followedAgentOf({ tree: snapshot, node }));

    const snapshotParents = parentIndexOf(snapshot);

    for (const card of agentCardsOf({ tree: snapshot, parent: node })) {
      const mine = followedItemOf({
        item: card,
        tree: snapshot,
        followed: node,
        parents: snapshotParents,
      });

      if (mine) session.hear(mine);
    }

    handlers.onReady();

    const usage = await watchNodeUsage({
      client,
      id: conversation,
      node,
      onChange: handlers.onUsage,
      signal: both,
    });

    void usage.ended.catch((caughtError: unknown) =>
      onTrouble(`✗ lost the usage: ${describeFailure(caughtError)}`),
    );

    const entries = await followNode({
      client,
      id: conversation,
      node,
      from: 'start',
      // Told as the entries are read, so a live frame comes in order with the entries around it.
      onLive: (frame) => session.hear(itemOfLiveFrame(frame)),
      signal: both,
    });

    return { ended: tellEntries({ entries, session, signal: both }) };
  } catch (caughtError) {
    stop.abort();
    throw asFollowFailure({ caughtError, target });
  }
}
