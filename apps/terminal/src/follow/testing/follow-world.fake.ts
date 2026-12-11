import { fakeServer } from '@sheavly/client/testing/fake-server.fake';
import type { FakeHandlers } from '@sheavly/client/testing/testing.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { subscribeRequestSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { nodeFeeds, routeChannels } from '../../testing/channels-feed.fake.js';
import { fakeConversationDetails } from '../../testing/workbook-run.fake.js';
import { backendOver } from '../../testing/remote-conversation.fake.js';
import { childNode, treeFeed } from '../../testing/tree-feed.fake.js';
import { usageFeed } from '../../testing/usage-feed.fake.js';
import { viewsFeed } from '../../testing/views-feed.fake.js';
import { MODEL_NAME } from '../follow.constants.js';
import { parseFollowArgs } from '../follow-args.utils.js';

export const WORLD_CONVERSATION = conversationIdSchema.parse(
  '00000000-0000-4000-8000-0000000000f1',
);

/** A model's id, as the tree carries it for an agent that runs on one. */
const MODEL = '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31';

/** Test-only: the sub-agent `helper` under the main agent, running on a model. */
export const HELPER = {
  ...childNode({ id: 'helper', kind: 'agent', title: 'Helper', spawnedBy: 'c1' }),
  modelId: MODEL,
  effort: 'medium',
};

/** The command line that follows `node` of the fake conversation. */
export const followArgs = (node: string) => [WORLD_CONVERSATION, node];

/**
 * Test-only: a running conversation on a fake backend, as a follower reaches it: its tree (the main
 * agent and `nodes`, the sub-agent `helper` unless a test says what else), the channels of its
 * agents, its usage, its views, and every request the backend received (`requests`), which is all a follower
 * may make: reads of the tree, the views, the usage and one agent's channel. A route a follower must never call
 * (open, resume, send, stop, close) answers `not_found` here and shows in the record.
 */
export function followWorld(
  params: {
    nodes?: object[];
    usage?: ReturnType<typeof usageFeed>;
    /** The views the backend serves: none yet unless a test says; `null` is a backend with no views channel. */
    views?: ReturnType<typeof viewsFeed> | null;
    handlers?: FakeHandlers;
  } = {},
) {
  const tree = treeFeed(params.nodes ?? [HELPER]);
  const channels = nodeFeeds();
  const usage = params.usage ?? usageFeed();
  const views = params.views === null ? undefined : (params.views ?? viewsFeed());
  const server = fakeServer({
    getConversation: () => fakeConversationDetails('/work', { id: MODEL, name: MODEL_NAME }),
    streamChannels: (call) =>
      routeChannels({ call, tree, nodes: channels, usage, ...(views && { views }) }),
    // A read of the tree as it stands: what a source of a bound log asks to know a node's kind.
    getTree: () => tree.snapshot(),
    ...params.handlers,
  });

  return {
    backend: backendOver(server),
    tree,
    channels,
    usage,
    views,
    /** The agent `helper`'s channel, which a follower replays from the start. */
    helper: channels.of('helper'),
    /** The name of every route that was called, in order. */
    routes: () => server.calls.map(({ name }) => name),
    /** What each subscribe request asked for, as the contract parses it. */
    subscriptions: () =>
      server.calls
        .filter(({ name }) => name === 'streamChannels')
        .map(({ call }) => subscribeRequestSchema.parse(call.body)),
  };
}

/** Test-only: the target a command line names, parsed as the command does. */
export const targetOf = (node: string) => parseFollowArgs(followArgs(node));
