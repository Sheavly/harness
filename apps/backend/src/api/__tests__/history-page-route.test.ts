import { describe, expect, it } from 'vitest';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { servedConversation } from '../../testing/served-conversation.fake.js';

// `QUERY /conversations/{id}/history`: the entries just before a cursor, for a client that replayed
// only the end of a long history. A conversation that ran one prompt holds the entries of its main
// agent's channel and of its tree, read here from the store and then asked for page by page.

const servers = useOpenedServers();

async function served() {
  const world = await servedConversation({ servers });
  const main =
    (await world.store.channels(world.conversation)).find((name) => !isConversationChannel(name)) ??
    '';
  const stored = await readChannel({ store: world.store, id: world.conversation, channel: main });

  return { ...world, main, cursors: stored.map(({ cursor }) => cursor) };
}

const page = (params: {
  world: Awaited<ReturnType<typeof served>>;
  channel: string;
  before: string;
  limit: number;
}) =>
  params.world.client.call('queryHistoryPage', {
    id: params.world.id,
    body: { channel: params.channel, before: params.before, limit: params.limit },
  });

describe('the history page route', () => {
  it('answers the entries just before a cursor, oldest first, and no more than the limit', async () => {
    const world = await served();
    const last = world.cursors.length - 1;

    expect(last).toBeGreaterThanOrEqual(3);

    const answered = await page({
      world,
      channel: world.main,
      before: `s${String(last)}`,
      limit: 2,
    });

    expect(answered.entries.map(({ cursor }) => cursor)).toEqual(
      world.cursors.slice(last - 2, last),
    );
  });

  it('answers the few entries there are when the channel begins sooner, and none before the first', async () => {
    const world = await served();
    const second = await page({ world, channel: world.main, before: 's2', limit: 10 });
    const first = await page({ world, channel: world.main, before: 's0', limit: 10 });

    expect(second.entries.map(({ cursor }) => cursor)).toEqual(['s0', 's1']);
    expect(first.entries).toEqual([]);
  });

  it.each(['tree', 'usage'])(
    'pages the conversation’s own %s channel as it stores it',
    async (channel) => {
      const world = await served();
      const stored = await readChannel({ store: world.store, id: world.conversation, channel });
      const last = stored.length - 1;
      const answered = await page({ world, channel, before: `s${String(last)}`, limit: 1_000 });

      expect(last).toBeGreaterThanOrEqual(1);
      expect(answered.entries.map(({ cursor }) => cursor)).toEqual(
        stored.slice(0, last).map(({ cursor }) => cursor),
      );
    },
  );

  it('refuses a cursor no entry has, and a channel the conversation lacks', async () => {
    const world = await served();

    await expect(
      page({ world, channel: world.main, before: 's99999', limit: 1 }),
    ).rejects.toMatchObject({ code: 'cursor_out_of_range' });
    await expect(
      page({ world, channel: 'no-such-node', before: 's1', limit: 1 }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refuses a limit over what a tail may ask, and a cursor of bytes, before it reads', async () => {
    const world = await served();

    await expect(
      world.client.call('queryHistoryPage', {
        id: world.id,
        // Not what the contract allows: sent as it is, to see the server refuse it.
        body: { channel: world.main, before: 's2', limit: 1_001 },
      }),
    ).rejects.toMatchObject({ code: 'bad_request' });
    await expect(
      world.client.call('queryHistoryPage', {
        id: world.id,
        body: { channel: world.main, before: 'b10', limit: 1 },
      }),
    ).rejects.toMatchObject({ code: 'bad_request' });
  });
});
