import { describe, expect, it } from 'vitest';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { reply } from '../../testing/api.fake.js';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { servedConversation } from '../../testing/served-conversation.fake.js';
import { framesOf } from '../../testing/subscription-frames.fake.js';

// The end of the replay over HTTP: what a client that starts from the start of several channels
// reads of each, the history, then the marker that says where it ended, then what comes live.

const servers = useOpenedServers();

/** The cursor of a frame that is an entry of its channel; the control frames and live frames have none to count. */
const entryCursor = (frame: SubscribeFrame) =>
  frame.type === 'head' ||
  frame.type === 'replayed' ||
  frame.type === 'end' ||
  frame.type === 'live' ||
  frame.type === 'snapshot'
    ? []
    : [frame.cursor];

describe('a subscription from the start, over HTTP', () => {
  it('reads, for each channel, its history, then the marker of where it ended, then what is written after', async () => {
    const world = await servedConversation({ servers, replies: [reply('one'), reply('two')] });
    const main =
      (await world.store.channels(world.conversation)).find(
        (name) => !isConversationChannel(name),
      ) ?? '';
    const stored = (channel: string) =>
      readChannel({ store: world.store, id: world.conversation, channel }).then((entries) =>
        entries.map((entry) => entry.cursor),
      );
    const history = { tree: await stored('tree'), [main]: await stored(main) };
    const body = { subscriptions: ['tree', main].map((channel) => ({ channel, from: 'start' })) };
    const next = framesOf(await world.client.open('streamChannels', { id: world.id, body }));
    const heard: { event: string; frame: SubscribeFrame }[] = [];

    // Everything up to both markers is the history: it is all there is until something is written.
    while (heard.filter(({ event }) => event === 'replayed').length < 2) {
      const got = await next();

      if (!got) break;

      heard.push(got);
    }

    for (const channel of ['tree', main]) {
      const mine = heard.filter(({ frame }) => frame.channel === channel);
      const marker = mine.at(-1);

      expect(
        mine.flatMap(({ frame }) => entryCursor(frame)),
        channel,
      ).toEqual(history[channel] ?? []);
      expect(marker, channel).toMatchObject({
        event: 'replayed',
        frame: { type: 'replayed', channel, cursor: history[channel]?.at(-1) },
      });
      expect(
        mine.slice(0, -1).map(({ event }) => event),
        channel,
      ).toEqual((history[channel] ?? []).map(() => 'entry'));
    }

    // Written after the marker: told live, once and in order, after the cursor it names.
    for await (const _frame of world.api.runOf({ id: world.id, text: 'again' }));

    await world.harness.nodeChannels?.flush();

    const everything = await stored(main);
    const wanted = everything.length - (history[main]?.length ?? 0);
    const after: string[] = [];

    while (after.length < wanted) {
      const got = await next();

      if (!got) break;

      if (got.frame.channel === main) after.push(...entryCursor(got.frame));
    }

    expect(wanted).toBeGreaterThan(0);
    expect(after).toEqual(everything.slice(history[main]?.length ?? 0));
  });
});
