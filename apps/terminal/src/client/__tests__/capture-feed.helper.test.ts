import { describe, expect, it } from 'vitest';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import { commandOpened, liveMessageDelta, outputText } from '@sheavly/client/testing/frames.fake';
import { subscribeRequestSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { MAX_TAIL_BYTES } from '@sheavly/protocol/subscription/subscription.constants';
import type { LiveFrame, SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { PROMPT_MESSAGE } from '../../chat/testing/prompt-answers.fake.js';
import { nodeFeeds, refusingStartOf, routeChannels } from '../../testing/channels-feed.fake.js';
import { itemIdOf } from '../../testing/item-feed.fake.js';
import { openOnFake } from '../../testing/remote-conversation.fake.js';
import { childNode, treeFeed, until } from '../../testing/tree-feed.fake.js';
import { replyItem } from '../../testing/workbook-backend.fake.js';
import { CAPTURE_NODE_CONNECTIONS } from '../client.constants.js';

const ITEM = itemIdOf(9);

/** Every entry the capture tells, as `channel:type`, in the order they arrive. */
function listener() {
  const heard: AttachedSource[] = [];
  const live: LiveFrame[] = [];

  return {
    heard,
    live,
    onEntry: (entry: AttachedSource) => void heard.push(entry),
    onLive: (frame: LiveFrame) => void live.push(frame),
    brief: () => heard.map((entry) => `${entry.channel}:${entry.type}`),
  };
}

const HELPER = childNode({ id: 'a2', kind: 'agent' });

/**
 * A connection's frames that tell `leave` once, when the server is done with the connection: as it
 * sends the end of the channel, which the host does before the client has read that frame.
 */
async function* heldConnection(params: {
  frames: AsyncGenerator<SubscribeFrame>;
  leave: () => void;
}): AsyncGenerator<SubscribeFrame> {
  let left = false;
  const leaveOnce = () => {
    if (!left) params.leave();

    left = true;
  };

  try {
    for await (const frame of params.frames) {
      if (frame.type === 'end') leaveOnce();

      yield frame;
    }
  } finally {
    leaveOnce();
  }
}

/** A conversation whose main agent's channel is open, to be captured. */
async function captured() {
  const tree = treeFeed();
  const nodes = nodeFeeds();

  nodes.of('main').opened();

  const opened = await openOnFake({ tree, nodes });
  const stop = new AbortController();
  const heard = listener();

  return { ...opened, stop, heard, nodes, tree };
}

/**
 * A capture that has heard the tree say the sub-agent `a2` opened and ended, while `a2`'s channel
 * has said only that it opened.
 */
async function heardHelperClose() {
  const world = await captured();
  const capture = await world.conversation.captureChannels({
    ...world.heard,
    signal: world.stop.signal,
  });

  world.nodes.of('a2').opened();
  world.tree.opened(HELPER);
  world.tree.closed(childNode({ id: 'a2', kind: 'agent', state: 'completed' }));
  await until(() => world.heard.brief().includes('tree:node_closed'));

  return { ...world, ...capture };
}

describe('capturing a conversation through its channels', () => {
  it('tells every entry of the tree and of the main agent from the start, even those told before it began', async () => {
    const { conversation, stop, heard, nodes, tree } = await captured();

    nodes.of('main').runStarted({ cause: 'prompt', messageId: PROMPT_MESSAGE, text: 'hi' });
    tree.promptStarted({ text: 'hi', messageId: PROMPT_MESSAGE });

    const { ended } = await conversation.captureChannels({ ...heard, signal: stop.signal });

    await until(() => heard.heard.length >= 5);
    stop.abort();
    await ended;

    expect(heard.brief()).toEqual(
      expect.arrayContaining([
        'tree:opened',
        'tree:node_opened',
        'tree:prompt_started',
        'main:opened',
        'main:run_started',
      ]),
    );
  });

  it('follows a node from its start once the tree tells of it, and the commands as well as the agents', async () => {
    const { conversation, stop, heard, nodes, tree } = await captured();
    const { ended } = await conversation.captureChannels({ ...heard, signal: stop.signal });
    const helper = nodes.of('a2');
    const command = nodes.of('c3');

    helper.opened();
    helper.item({ item: replyItem({ n: 1, text: 'Found a.ts.' }) });
    tree.opened(HELPER);
    command.raw(commandOpened('c3'));
    command.raw(outputText({ name: 'c3', offset: 0, text: 'built\n' }));
    tree.opened(childNode({ id: 'c3', kind: 'command' }));
    await until(() => heard.heard.length >= 8);
    stop.abort();
    await ended;

    expect(heard.brief()).toEqual(
      expect.arrayContaining(['a2:opened', 'a2:item', 'c3:opened', 'c3:output']),
    );
  });

  it('tells each entry of one channel in the channel’s order', async () => {
    const { conversation, stop, heard, nodes } = await captured();
    const { ended } = await conversation.captureChannels({ ...heard, signal: stop.signal });

    for (let n = 1; n <= 5; n += 1) {
      nodes.of('main').item({ item: replyItem({ n, text: `part ${String(n)}` }) });
    }

    await until(() => heard.heard.filter(({ type }) => type === 'item').length === 5);
    stop.abort();
    await ended;

    const cursors = heard.heard
      .filter((entry) => entry.channel === 'main')
      .map((entry) => entry.cursor);

    expect(cursors).toEqual(['s0', 's1', 's2', 's3', 's4', 's5']);
  });

  it('tells what an item says as it happens, which no channel stores, of every channel', async () => {
    const { conversation, stop, heard, nodes, server } = await captured();
    const { ended } = await conversation.captureChannels({ ...heard, signal: stop.signal });

    // A live frame is told to the channels connected now: the tree's, then the main agent's.
    await until(() => server.calls.filter(({ name }) => name === 'streamChannels').length >= 2);
    nodes
      .of('main')
      .liveFrame(liveMessageDelta({ name: 'main', itemId: ITEM, offset: 0, text: 'He' }));
    await until(() => heard.live.length === 1);
    stop.abort();
    await ended;

    expect(heard.live.map((frame) => frame.channel)).toEqual(['main']);
  });

  it('settles once the nodes the tree saw close have delivered their last entries', async () => {
    const { stop, heard, nodes, ended, settled } = await heardHelperClose();
    const helper = nodes.of('a2');
    let done = false;
    const waiting = settled(new AbortController().signal);

    void waiting.then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    // The tree said it ended, and its channel has not: what it still says would be lost.
    expect(done).toBe(false);

    helper.item({ item: replyItem({ n: 1, text: 'Last words.' }) });
    helper.closed();

    expect(await waiting).toBe(true);
    expect(heard.brief()).toEqual(expect.arrayContaining(['a2:item', 'a2:closed']));
    stop.abort();
    await ended;
  });

  it('stops waiting for a node that never closes when the signal it is given aborts, saying it did not settle', async () => {
    const { stop, ended, settled } = await heardHelperClose();
    const settle = new AbortController();
    const waiting = settled(settle.signal);

    settle.abort();
    expect(await waiting).toBe(false);
    stop.abort();
    await ended;
  });

  it('follows a node past the connections a conversation serves once others have closed, never refused', async () => {
    const SERVER_LIMIT = 44;
    const COUNT = 45;
    const tree = treeFeed();
    const nodes = nodeFeeds();
    let open = 0;
    let peak = 0;

    nodes.of('main').opened();

    const { conversation, server } = await openOnFake({
      tree,
      nodes,
      handlers: {
        // As the host does: one connection past what it serves is refused.
        streamChannels: (call) => {
          if (open >= SERVER_LIMIT) {
            return { refuse: { status: 429, code: 'too_many_subscriptions' } };
          }

          const frames = routeChannels({ call, tree, nodes });

          if ('refuse' in frames) return frames;

          open += 1;
          peak = Math.max(peak, open);

          return heldConnection({ frames, leave: () => void (open -= 1) });
        },
      },
    });
    const heard = listener();
    const stop = new AbortController();
    const { ended, settled } = await conversation.captureChannels({
      ...heard,
      signal: stop.signal,
    });
    const failure = ended.then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );
    const ids = Array.from({ length: COUNT }, (_, index) => `n${String(index)}`);

    for (const id of ids) {
      nodes.of(id).opened();
      tree.opened(childNode({ id, kind: 'agent' }));
    }

    // Every node is open at once, past what the server serves: those past the limit wait.
    await until(
      () =>
        server.calls.filter(({ name }) => name === 'streamChannels').length >=
        CAPTURE_NODE_CONNECTIONS + 1,
    );
    await new Promise((resolve) => setTimeout(resolve, 100));

    for (const id of ids) {
      nodes.of(id).closed();
      tree.closed(childNode({ id, kind: 'agent', state: 'completed' }));
    }

    // The tree has told of every node and its end before the wait begins, as it does in a run.
    await until(
      () => heard.brief().filter((entry) => entry === 'tree:node_closed').length === COUNT,
    );

    const settledInTime = await settled(AbortSignal.timeout(10_000));

    stop.abort();
    expect(await failure).toBeUndefined();
    expect(settledInTime).toBe(true);
    expect(heard.brief().filter((entry) => entry.endsWith(':closed'))).toHaveLength(COUNT);
    // The tree's connection, and no more node connections than the limit.
    expect(peak).toBeLessThanOrEqual(CAPTURE_NODE_CONNECTIONS + 1);
  });

  it('does not settle while a node waits for a connection, however many have closed', async () => {
    const { conversation, nodes, tree, server } = await captured();
    const heard = listener();
    const stop = new AbortController();
    const { ended, settled } = await conversation.captureChannels({
      ...heard,
      signal: stop.signal,
    });

    // The main agent's channel never closes and holds one connection, so one of these waits.
    for (let index = 0; index < CAPTURE_NODE_CONNECTIONS; index += 1) {
      nodes.of(`w${String(index)}`).opened();
      tree.opened(childNode({ id: `w${String(index)}`, kind: 'agent' }));
    }

    // The tree's connection and every one the limit allows are open: nothing more is asked for.
    await until(
      () =>
        server.calls.filter(({ name }) => name === 'streamChannels').length >=
        CAPTURE_NODE_CONNECTIONS + 1,
    );

    expect(await settled(AbortSignal.timeout(100))).toBe(false);
    stop.abort();
    await ended;
  });

  it('ends quietly when its signal aborts', async () => {
    const { conversation, stop, heard } = await captured();
    const { ended } = await conversation.captureChannels({ ...heard, signal: stop.signal });

    stop.abort();
    await expect(ended).resolves.toBeUndefined();
  });

  it('fails, saying which channel, when the tree can no longer be followed', async () => {
    const { conversation, stop, heard, tree } = await captured();
    const { ended } = await conversation.captureChannels({ ...heard, signal: stop.signal });

    tree.failed();
    await expect(ended).rejects.toMatchObject({ name: 'ChannelFailedError', channel: 'tree' });
  });

  it('fails when a node the tree names has no channel to follow, with the backend’s refusal', async () => {
    const { conversation, stop, heard, tree } = await captured();
    const { ended } = await conversation.captureChannels({ ...heard, signal: stop.signal });

    tree.opened(childNode({ id: 'ghost', kind: 'command' }));
    await expect(ended).rejects.toMatchObject({ name: 'RefusedError', code: 'not_found' });
  });

  it('follows the tail of a command’s output that is too long to read from its start', async () => {
    const tree = treeFeed();
    const nodes = nodeFeeds();

    nodes.of('main').opened();
    nodes.of('c3').raw(outputText({ name: 'c3', offset: 0, text: 'the end\n' }));

    const { conversation, server } = await openOnFake({
      tree,
      nodes,
      handlers: refusingStartOf({ channel: 'c3', tree, nodes }),
    });
    const heard = listener();
    const stop = new AbortController();
    const { ended, tailed } = await conversation.captureChannels({
      ...heard,
      signal: stop.signal,
    });

    expect(tailed()).toEqual([]);
    tree.opened(childNode({ id: 'c3', kind: 'command' }));
    await until(() => heard.brief().includes('c3:output'));
    stop.abort();
    await ended;
    expect(tailed()).toEqual(['c3']);

    const asked = server.calls
      .filter(({ name }) => name === 'streamChannels')
      .flatMap(({ call }) => subscribeRequestSchema.parse(call.body).subscriptions)
      .filter(({ channel }) => channel === 'c3')
      .map(({ from }) => from);

    expect(asked).toEqual(['start', `tail:${String(MAX_TAIL_BYTES)}`]);
  });
});
