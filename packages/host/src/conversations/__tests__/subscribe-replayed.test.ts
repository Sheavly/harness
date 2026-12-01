import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '@sheavly/core/message/message.types';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeRequestSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { scriptedConversations } from '../../testing/conversations.fake.js';
import { refusalOf } from '../../testing/subscription-world.fake.js';

/** A model turn that says something and reports what it used, so the usage channel has entries. */
const reply: StreamEvent[] = [
  { type: 'text_delta', text: 'one' },
  {
    type: 'done',
    stopReason: 'end_turn',
    usage: {
      tokens: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      estimatedCostUsd: 0.01,
    },
  },
];

/** A kept conversation that ran one prompt, with every channel it writes stored. */
async function ranOnce() {
  const store = new MemoryConversationStore();
  const { conversations } = scriptedConversations({ store, replies: [reply, reply] });
  const id = await conversations.start();
  const prompt = async (text: string) => {
    await collect((await conversations.send({ id, prompt: { text } })).events);

    const { harness } = conversations.get(id);

    await harness.nodeChannels?.flush();
    await harness.treeChannel?.flush();
    await harness.usageChannel?.flush();
  };

  await prompt('first');

  const [main = ''] = (await store.channels(id)).filter((name) => !isConversationChannel(name));

  return { store, id, conversations, prompt, main };
}

type KeptConversation = Awaited<ReturnType<typeof ranOnce>>;

/** The request that follows each of `channels` from the start. */
const fromStart = (channels: string[]) =>
  subscribeRequestSchema.parse({
    subscriptions: channels.map((channel) => ({ channel, from: 'start' })),
  });

/** The cursors of the stored channel, oldest first. */
const storedCursors = async (params: {
  store: KeptConversation['store'];
  id: ConversationId;
  name: string;
}) =>
  (await readChannel({ store: params.store, id: params.id, channel: params.name })).map(
    (entry) => entry.cursor,
  );

/** The cursors of the entries among the frames: not the control frames, a live one or a snapshot. */
const entryCursors = (frames: SubscribeFrame[]) =>
  frames.flatMap((frame) =>
    frame.type === 'head' ||
    frame.type === 'replayed' ||
    frame.type === 'end' ||
    frame.type === 'live' ||
    frame.type === 'snapshot'
      ? []
      : [frame.cursor],
  );

describe('the end of the replay, over several channels of one request', () => {
  it('comes once per channel, after its history and before what was told after it, with none missing or repeated', async () => {
    const world = await ranOnce();
    const names = ['tree', world.main, 'usage'];
    const before = new Map<string, string[]>();

    for (const name of names) {
      before.set(name, await storedCursors({ ...world, name }));
    }

    const subscription = await world.conversations.subscribe({
      id: world.id,
      request: fromStart(names),
    });
    const frames: SubscribeFrame[] = [];
    const reading = (async () => {
      for await (const frame of subscription.frames()) frames.push(frame);
    })();

    // Written while the subscription is connected: told after the history it read.
    await world.prompt('second');
    await world.conversations.close(world.id);
    await reading;

    for (const name of names) {
      const mine = frames.filter((frame) => frame.channel === name);
      const history = before.get(name) ?? [];
      const markers = mine.flatMap((frame, at) => (frame.type === 'replayed' ? [at] : []));
      const [marker = -1] = markers;
      const everything = await storedCursors({ ...world, name });
      const after = entryCursors(mine.slice(marker + 1));

      expect(markers, name).toHaveLength(1);
      expect(entryCursors(mine.slice(0, marker)), name).toEqual(history);
      expect(mine[marker], name).toMatchObject({ cursor: history.at(-1) });
      // After the marker: what was stored after the history, in order, with no gap and no repeat.
      expect(after, name).toEqual(everything.slice(history.length, history.length + after.length));
    }

    const mainAfter = entryCursors(frames.filter((frame) => frame.channel === world.main));

    expect(mainAfter.length).toBeGreaterThan(before.get(world.main)?.length ?? 0);
  });

  it('is sent by a subscription from a cursor and from a tail, and not by one from now', async () => {
    const world = await ranOnce();
    const history = await storedCursors({ ...world, name: world.main });
    const positions = ['s2', 'tail:2', 'now'];
    const reads = await Promise.all(
      positions.map(async (from) => {
        const subscription = await world.conversations.subscribe({
          id: world.id,
          request: subscribeRequestSchema.parse({ subscriptions: [{ channel: world.main, from }] }),
        });
        const frames: SubscribeFrame[] = [];

        return {
          frames,
          reading: (async () => {
            for await (const frame of subscription.frames()) frames.push(frame);
          })(),
        };
      }),
    );

    await world.conversations.close(world.id);
    await Promise.all(reads.map(({ reading }) => reading));

    const marks = reads.map(({ frames }) =>
      frames.filter((frame) => frame.type === 'replayed' || frame.type === 'head'),
    );

    expect(marks).toEqual([
      [{ type: 'replayed', channel: world.main, cursor: history.at(-1) }],
      [{ type: 'replayed', channel: world.main, cursor: history.at(-1) }],
      [{ type: 'head', channel: world.main, cursor: history.at(-1) }],
    ]);
  });

  it('is not sent for a request whose history is refused, whichever channel the refusal is for', async () => {
    const { conversations, id, main } = await ranOnce();
    const asks = (second: string) =>
      subscribeRequestSchema.parse({
        subscriptions: [
          { channel: 'tree', from: 'start' },
          { channel: main, from: second },
        ],
      });

    expect(await refusalOf(conversations.subscribe({ id, request: asks('s999') }))).toMatchObject({
      reason: 'cursor_out_of_range',
    });
    expect(await refusalOf(conversations.subscribe({ id, request: asks('b4') }))).toMatchObject({
      reason: 'bad_request',
    });
  });
});
