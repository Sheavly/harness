import { describe, expect, it } from 'vitest';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { servedConversation } from '../../testing/served-conversation.fake.js';
import { framesOf } from '../../testing/subscription-frames.fake.js';

// The write order of a conversation over HTTP: the entries of two channels, subscribed to from
// their start, carry one numbering that says which was written first.

const servers = useOpenedServers();

describe('the write order, over HTTP', () => {
  it('is on the entries of the tree and of the main agent’s channel, rising in the order the actions were performed', async () => {
    const world = await servedConversation({ servers });
    const main = world.harness.sessions.nodeIdOf(world.harness.mainSession.id);

    if (main === undefined) throw new Error('the main agent has no node');

    const stored = await Promise.all(
      ['tree', main].map((channel) =>
        readChannel({ store: world.store, id: world.conversation, channel }),
      ),
    );
    const wanted = stored.flat().length;
    const next = framesOf(
      await world.client.open('streamChannels', {
        id: world.id,
        body: {
          subscriptions: [
            { channel: 'tree', from: 'start' },
            { channel: main, from: 'start' },
          ],
        },
      }),
    );
    const served: { channel: string; type: string; order: number | undefined }[] = [];

    while (served.length < wanted) {
      const each = await next();

      if (each === undefined) break;

      if (each.event !== 'entry' || !('channel' in each.frame)) continue;

      const { channel, type } = each.frame;

      served.push({ channel, type, order: 'order' in each.frame ? each.frame.order : undefined });
    }

    const merged = served.toSorted((a, b) => Number(a.order) - Number(b.order));
    const at = (channel: string, type: string) =>
      merged.findIndex((each) => each.channel === channel && each.type === type);

    expect(served).toHaveLength(wanted);
    expect(new Set(served.map(({ order }) => order)).size).toBe(wanted);
    expect(served.every(({ order }) => Number.isSafeInteger(order))).toBe(true);
    // What the entry says over HTTP is what the store holds.
    expect(served.map(({ order }) => order).toSorted()).toEqual(
      stored
        .flat()
        .map(({ order }) => order)
        .toSorted(),
    );
    // The main agent was told open, then its prompt started a run, then the tree learned it ran.
    expect(at(main, 'opened')).toBeGreaterThanOrEqual(0);
    expect(at(main, 'opened')).toBeLessThan(at(main, 'run_started'));
    expect(at('tree', 'node_opened')).toBeLessThan(at(main, 'run_started'));
  });
});
