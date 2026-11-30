import { describe, expect, it } from 'vitest';
import { unreadableWhileFailing } from '../../testing/damaged-channels.fake.js';
import { logIn, storedState } from '../../testing/earlier-conversation.fake.js';
import {
  byChannel,
  childLog,
  commandLog,
  healthySubtree,
  ofChannels,
  readableLog,
  storeOf,
} from '../../testing/migration-logs.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import { AgentChannelMigration } from '../agent-channel-migration.service.js';

const id = conversationId;

const at = (channel: string) => ({ channel, cursor: 's2' });

/**
 * A main agent with two sub-agents, each with a command, and a grandchild under the first. Another
 * tree, with a root of its own, sits beside it.
 */
const conversation = () => ({
  'main-a': readableLog({ channel: 'main-a' }),
  c1: childLog({ channel: 'c1', spawnedAt: at('main-a') }),
  c2: childLog({ channel: 'c2', spawnedAt: at('main-a') }),
  g: childLog({ channel: 'g', spawnedAt: at('c1') }),
  'cmd-1': commandLog({ channel: 'cmd-1', spawnedAt: at('c1') }),
  'cmd-2': commandLog({ channel: 'cmd-2', spawnedAt: at('c2') }),
  ...healthySubtree(),
});

const TREE = ['main-a', 'c1', 'c2', 'g', 'cmd-1', 'cmd-2'];

describe('a tree with an unreadable channel', () => {
  it.each([
    {
      broken: 'c1',
      reasons: {
        c1: 'store_read',
        g: 'parent_unreadable',
        'cmd-1': 'parent_unreadable',
        'main-a': 'linked_unreadable',
        c2: 'linked_unreadable',
        'cmd-2': 'linked_unreadable',
      },
    },
    {
      broken: 'g',
      reasons: {
        g: 'store_read',
        'main-a': 'linked_unreadable',
        c1: 'linked_unreadable',
        c2: 'linked_unreadable',
        'cmd-1': 'linked_unreadable',
        'cmd-2': 'linked_unreadable',
      },
    },
  ])(
    'stays in the earlier form as a whole, reported, with $broken broken in the middle, and the other tree migrates',
    async ({ broken, reasons }) => {
      // A read of the broken log fails after its first entry, as a line that is not JSON does.
      const store = await storeOf(conversation());
      const before = await storedState({ store });
      const result = await new AgentChannelMigration({
        store: unreadableWhileFailing({ store, channel: broken }),
        id,
      }).run();
      const after = await storedState({ store });

      expect(byChannel(result.unreadable)).toEqual(
        Object.entries(reasons)
          .map(([channel, reason]) => ({ channel, reason }))
          .toSorted((left, right) => left.channel.localeCompare(right.channel)),
      );

      expect(ofChannels({ state: after, channels: TREE })).toEqual(
        ofChannels({ state: before, channels: TREE }),
      );
      expect(ofChannels({ state: after, channels: TREE }).kept).toEqual([]);

      expect(result.migrated.toSorted()).toEqual(['kid-1', 'main-1']);
      expect(result.rewritten).toEqual(['kid-1']);
      expect(result.redone).toBe(false);
      expect(await store.migrateChannels(id).pending()).toEqual([]);
    },
  );

  it.each(['c1', 'g'])(
    'migrates whole once %s can be read, every link naming the right entry',
    async (broken) => {
      const first = await storeOf(conversation());

      await new AgentChannelMigration({
        store: unreadableWhileFailing({ store: first, channel: broken }),
        id,
      }).run();

      // The same conversation, as it is after the repair of the log.
      const repaired = await storeOf((await storedState({ store: first })).logs);
      const result = await new AgentChannelMigration({ store: repaired, id }).run();
      const after = await storedState({ store: repaired });

      expect(result.unreadable).toEqual([]);
      expect(result.migrated.toSorted()).toEqual(['c1', 'c2', 'g', 'main-a']);
      expect(result.rewritten.toSorted()).toEqual(['c1', 'c2', 'cmd-1', 'cmd-2', 'g']);

      const parents = { c1: 'main-a', c2: 'main-a', g: 'c1', 'cmd-1': 'c1', 'cmd-2': 'c2' };

      for (const [channel, parent] of Object.entries(parents)) {
        expect(logIn({ state: after, channel })[0]).toMatchObject({
          spawnedAt: { channel: parent, cursor: 's1' },
        });
        // The entry named is the turn end, which the item form keeps as the second entry.
        expect(logIn({ state: after, channel: parent })[1]?.type).toBe('event');
      }
    },
  );
});
