import { describe, expect, it } from 'vitest';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeRequestSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { progressOps, putRequest } from '@sheavly/runtime/testing/views-world.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';

const build = { by: 'extension', extension: 'build' } as const;

/** What a client that never asks for views asks for: the tree, usage and the main agent. */
type Followed = 'tree' | 'usage' | 'main';

/**
 * A kept conversation that ran two prompts. With `views`, an extension puts and patches views in
 * it before, between and after the prompts, so its views channel writes while the others do.
 */
async function ranWith(params: { views: boolean }) {
  const { conversations } = scriptedConversations({
    store: new MemoryConversationStore(),
    replies: [say('one'), say('two')],
  });
  const id = await conversations.start();
  const registry = conversations.get(id).harness.viewsChannel;

  if (!registry) throw new Error('a kept conversation has a views registry');

  const touchViews = async (round: number) => {
    if (!params.views) return;

    registry.put(putRequest({ key: `view-${String(round)}` }));
    registry.put(putRequest({ owner: { by: 'harness' }, key: 'status', surface: 'status' }));
    registry.patch({ owner: build, key: `view-${String(round)}`, ops: progressOps(0.5) });
    await registry.flush();
  };

  await touchViews(0);
  await collect((await conversations.send({ id, prompt: { text: 'go' } })).events);
  await touchViews(1);
  await collect((await conversations.send({ id, prompt: { text: 'again' } })).events);
  await touchViews(2);
  await conversations.get(id).harness.nodeChannels?.flush();
  await conversations.get(id).harness.usageChannel?.flush();

  return { conversations, id };
}

/** Every frame an ordinary subscription to `channels` from `from` gets up to its replay markers. */
async function framesOf(params: {
  world: Awaited<ReturnType<typeof ranWith>>;
  channels: Followed[];
  from: 'start' | 'snapshot';
}) {
  const { conversations, id } = params.world;
  const harness = conversations.get(id).harness;
  const main = harness.sessions.nodeIdOf(harness.mainSession.id);

  if (!main) throw new Error('the main session is a node of its conversation');

  const names = params.channels.map((channel) => (channel === 'main' ? main : channel));
  const from = (name: string) =>
    params.from === 'snapshot' && name === main ? 'start' : params.from;
  const subscription = await conversations.subscribe({
    id,
    request: subscribeRequestSchema.parse({
      subscriptions: names.map((channel) => ({ channel, from: from(channel) })),
    }),
  });
  const frames: SubscribeFrame[] = [];
  let pending = names.length;

  for await (const frame of subscription.frames()) {
    frames.push(frame);

    if (frame.type === 'replayed' || (frame.type === 'snapshot' && frame.channel !== main)) {
      pending -= 1;
    }

    if (pending === 0) break;
  }

  subscription.close();

  return frames;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;

/**
 * The frames as JSON, with what a run makes up for itself named by when it first appears: each
 * random id by its place, each `order` by its rank among the frames'. The write order is one
 * counter of the whole conversation, so the views entries take numbers between the others': the
 * gaps differ and the order of the frames does not.
 */
function normalised(frames: SubscribeFrame[]) {
  const orders = frames
    .flatMap((frame) => ('order' in frame && typeof frame.order === 'number' ? [frame.order] : []))
    .sort((left, right) => left - right);
  const json = JSON.stringify(frames, (key, value: unknown) =>
    key === 'order' && typeof value === 'number' ? orders.indexOf(value) : value,
  );
  const ids = new Map<string, number>();

  return json.replaceAll(
    UUID,
    (id) => `uuid-${String(ids.set(id, ids.get(id) ?? ids.size).get(id))}`,
  );
}

describe('a subscription that does not ask for views', () => {
  useFixedClock();

  it.each([
    ['the tree, usage and the main agent from their start', ['tree', 'usage', 'main'], 'start'],
    [
      'the tree and usage from their snapshots, and the main agent from its start',
      ['tree', 'usage', 'main'],
      'snapshot',
    ],
  ] as const)(
    'gets the same frames, byte for byte, whatever is put in the views of its conversation: %s',
    async (_name, channels, from) => {
      const without = await framesOf({
        world: await ranWith({ views: false }),
        channels: [...channels],
        from,
      });
      const withViews = await framesOf({
        world: await ranWith({ views: true }),
        channels: [...channels],
        from,
      });

      expect(without.length).toBeGreaterThan(6);
      expect(withViews.some((frame) => 'channel' in frame && frame.channel === 'views')).toBe(
        false,
      );
      expect(normalised(withViews)).toBe(normalised(without));
    },
  );
});
