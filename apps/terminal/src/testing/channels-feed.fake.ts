import {
  agentClosed,
  agentEvent,
  agentEventOmitted,
  agentItem,
  agentOpened,
  agentRunStarted,
  agentUpdated,
  endedAs,
  headAt,
} from '@sheavly/client/testing/frames.fake';
import type { FakeCall, FakeHandlers, FakeRefusal } from '@sheavly/client/testing/testing.types';
import {
  TREE_CHANNEL_NAME,
  USAGE_CHANNEL_NAME,
  VIEWS_CHANNEL_NAME,
} from '@sheavly/protocol/node/node.constants';
import type { LiveFrame, SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeRequestSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { liveFeed } from './live-feed.fake.js';
import type { treeFeed } from './tree-feed.fake.js';
import type { usageFeed } from './usage-feed.fake.js';
import type { viewsFeed } from './views-feed.fake.js';

/**
 * Test-only: an agent's channel as a backend sends it to a subscriber: from `now`, where the
 * channel stands (`head`) and then each entry published after, in order; from `start` or a cursor,
 * the entries kept after it first. Its entries are numbered from 1, as the channel's cursor is.
 */
export function nodeFeed(name: string) {
  const live = liveFeed<SubscribeFrame>();
  const kept: { n: number; frame: SubscribeFrame }[] = [];
  let n = 0;
  /** How the channel ended, once it has: a subscriber that comes later is told it after the entries. */
  let over: SubscribeFrame | undefined;

  /** Stores the next entry, made as entry number `n`, and sends it to the subscribers. */
  const publish = (make: (number: number) => SubscribeFrame) => {
    n += 1;

    const frame = make(n);

    kept.push({ n, frame });
    live.publish(frame);
  };

  function follow(from: string): AsyncGenerator<SubscribeFrame> {
    // Subscribed now, so what is published before the first read is kept, as the connection's is.
    const after = live.follow();
    const resumedAfter = /^s(\d+)$/.exec(from)?.[1];
    const first =
      from === 'now'
        ? [headAt({ name, cursor: `s${String(n)}` })]
        : kept
            .filter((entry) => resumedAfter === undefined || entry.n > Number(resumedAfter))
            .map(({ frame }) => frame);

    async function* read(): AsyncGenerator<SubscribeFrame> {
      yield* first;

      if (over) {
        yield over;

        return;
      }

      yield* after;
    }

    return read();
  }

  return {
    follow,
    /** Tells subscribers the agent's channel opened: its first entry, which a cursor never skips. */
    opened: () => {
      const frame = agentOpened(name);

      kept.push({ n: 0, frame });
      live.publish(frame);
    },
    /**
     * Tells subscribers of an entry as it is (a command's output, its opening and closing), which
     * the agent's methods cannot make. It is kept for `start`, not numbered.
     */
    raw: (frame: SubscribeFrame) => {
      kept.push({ n: 0, frame });
      live.publish(frame);
    },
    /** Ends the channel `completed` after the entries given with `raw`. */
    completed: () => {
      over = endedAs({ name, reason: 'completed' });
      live.publish(over);
    },
    /** Tells subscribers of a loop event of the agent (`lastSeq` when it merged text deltas). */
    event: (params: { event: object; messageId?: string; lastSeq?: number }) =>
      publish((number) => agentEvent({ name, n: number, ...params })),
    /** Tells subscribers of an event too large to store. */
    omitted: (params: {
      eventType: string;
      seq: number;
      size: number;
      call?: { id: string; name: string };
    }) => publish((number) => agentEventOmitted({ name, n: number, ...params })),
    /** Tells subscribers of a completed item (not yet parsed), which the channel stores. */
    item: (params: { item: object; messageId?: string }) =>
      publish((number) => agentItem({ name, n: number, ...params })),
    /**
     * Tells the subscribers connected now of a live frame. It is not stored and has no cursor, so
     * a subscription that starts later is never told of it.
     */
    liveFrame: (frame: LiveFrame) => live.publish(frame),
    /** Tells subscribers where a run starts. */
    runStarted: (params: { cause: 'prompt' | 'wake'; messageId: string; text?: string }) =>
      publish((number) => agentRunStarted({ name, n: number, ...params })),
    /** Tells subscribers the agent changed: it is as it was, running, with `status`. */
    updated: (status?: string) =>
      publish((number) => agentUpdated({ name, n: number, ...(status && { status }) })),
    /** Ends the channel as it does when the agent ends: its `closed` entry, then `completed`. */
    closed: () => {
      publish((number) => agentClosed({ name, n: number }));
      over = endedAs({ name, reason: 'completed' });
      live.publish(over);
    },
    /** Ends the channel `failed`, as it does when storing it failed or its conversation closed. */
    failed: () => {
      over = endedAs({ name, reason: 'failed' });
      live.publish(over);
    },
  };
}

/** Test-only: the agents' channels a fake backend has, each made the first time it is asked for. */
export function nodeFeeds() {
  const feeds = new Map<string, ReturnType<typeof nodeFeed>>();

  return {
    /** The channel of agent `name`, which a backend then has. */
    of: (name: string) => {
      const feed = feeds.get(name) ?? nodeFeed(name);

      feeds.set(name, feed);

      return feed;
    },
    /** The channel of agent `name` when a backend has one. */
    find: (name: string) => feeds.get(name),
  };
}

/**
 * Test-only: the handlers of a backend that refuses to read the channel of node `channel` from its
 * start (`bad_request`, as for a channel longer than one request may read) and answers every other
 * subscription as `routeChannels` does.
 */
export function refusingStartOf(params: {
  channel: string;
  tree: ReturnType<typeof treeFeed>;
  nodes: ReturnType<typeof nodeFeeds>;
}): FakeHandlers {
  const { channel, tree, nodes } = params;

  return {
    streamChannels: (call) => {
      const [subscription] = subscribeRequestSchema.parse(call.body).subscriptions;

      return subscription?.channel === channel && subscription.from === 'start'
        ? { refuse: { status: 400, code: 'bad_request' } }
        : routeChannels({ call, tree, nodes });
    },
  };
}

/**
 * Test-only: what a fake backend's `streamChannels` answers a subscription: the tree channel's
 * frames, the usage channel's and the views channel's (when the backend has one: a backend with
 * no views channel refuses it `not_found`, as an older one does), or the frames of the agent's channel it
 * names from where it asks (`from`), or `not_found` for a node the backend has no channel for.
 */
export function routeChannels(params: {
  call: FakeCall;
  tree: ReturnType<typeof treeFeed>;
  nodes: ReturnType<typeof nodeFeeds>;
  usage?: ReturnType<typeof usageFeed>;
  views?: ReturnType<typeof viewsFeed>;
}): AsyncGenerator<SubscribeFrame> | FakeRefusal {
  const { call, tree, nodes, usage, views } = params;
  const [subscription] = subscribeRequestSchema.parse(call.body).subscriptions;

  if (!subscription || subscription.channel === TREE_CHANNEL_NAME) {
    return tree.follow(subscription?.from === 'start' ? 'start' : 'snapshot');
  }

  if (subscription.channel === USAGE_CHANNEL_NAME && usage) return usage.follow();

  if (subscription.channel === VIEWS_CHANNEL_NAME && views) return views.follow(subscription.from);

  const feed = nodes.find(subscription.channel);

  return feed ? feed.follow(subscription.from) : { refuse: { status: 404, code: 'not_found' } };
}
