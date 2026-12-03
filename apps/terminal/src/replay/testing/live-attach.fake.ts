import { attachChannels } from '@sheavly/client/attach/attach-channels.helper';
import { agentNode, endedAs, replayedAt, treeSnapshot } from '@sheavly/client/testing/frames.fake';
import { served } from '@sheavly/client/testing/subscription-server.fake';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { subscribeFrameSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { Renderer } from '../../render/render.service.js';
import { itemsOfAttachedEntry } from '../../transcript/transcript.utils.js';

/**
 * Test-only: what a chat that attached to a running conversation draws of its history, written as
 * the plain log. The conversation is the one `channels` holds (the tree's and the main agents'
 * entries, as `conversationChannels` makes them): a backend that serves them is read by the
 * real `attachChannels` (it orders the entries by `order` and folds the tree), and each entry of
 * its replay goes through `itemsOfAttachedEntry` and `Renderer.item`, as `followAttached` does.
 * The tree is sent before the agent's channel, so only the merge can put them in write order.
 */
export async function liveText(params: {
  channels: Record<string, readonly object[]>;
  /** The main agents of the lineage, oldest first: `a1` unless a reopen made more. */
  mains?: readonly string[];
}): Promise<string> {
  const { channels, mains = ['a1'] } = params;
  const framesOf = (name: string) =>
    (channels[name] ?? []).map((entry) => subscribeFrameSchema.parse(entry));
  const tree = framesOf('tree');
  const world = served({
    connections: [
      [treeSnapshot({ n: tree.length, nodes: mains.map((id) => agentNode({ id })) })],
      [
        ...tree,
        replayedAt({ name: 'tree', cursor: `s${String(tree.length - 1)}` }),
        ...mains.flatMap((name) => [
          ...framesOf(name),
          replayedAt({ name, cursor: `s${String(framesOf(name).length - 1)}` }),
        ]),
        endedAs({ name: 'tree', reason: 'completed' }),
        ...mains.map((name) => endedAs({ name, reason: 'completed' })),
      ],
    ],
  });
  const attached = await attachChannels({
    client: world.client,
    id: conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab'),
    signal: new AbortController().signal,
  });
  let out = '';
  const renderer = new Renderer((text) => void (out += text));

  for (const entry of attached.replay) {
    for (const item of itemsOfAttachedEntry(entry)) renderer.item(item);
  }

  await attached.live.return(undefined);

  return out;
}
