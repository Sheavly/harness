import { describe, expect, it } from 'vitest';
import type { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { logIn, storedState } from '../../testing/earlier-conversation.fake.js';
import {
  byChannel,
  childLog,
  commandLog,
  damagedLog,
  healthySubtree,
  ofChannels,
  readableLog,
  storeOf,
} from '../../testing/migration-logs.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import { AgentChannelMigration } from '../agent-channel-migration.service.js';
import { spawnedAtPositionSchema } from '../migration.validator.js';

const id = conversationId;

const run = async (store: MemoryConversationStore) =>
  new AgentChannelMigration({ store, id }).run();

/** A conversation whose `parent-1` cannot be read, with a child, a grandchild and a command below it. */
const damagedFamily = () => ({
  'parent-1': damagedLog('parent-1'),
  'child-1': childLog({ channel: 'child-1', spawnedAt: { channel: 'parent-1', cursor: 's2' } }),
  'grand-1': childLog({ channel: 'grand-1', spawnedAt: { channel: 'child-1', cursor: 's2' } }),
  'cmd-1': commandLog({ channel: 'cmd-1', spawnedAt: { channel: 'parent-1', cursor: 's2' } }),
});

describe('the descendants of an unreadable agent channel', () => {
  it('stay in the earlier form, byte for byte, with their own reason, and a healthy subtree migrates', async () => {
    const store = await storeOf({ ...damagedFamily(), ...healthySubtree() });
    const before = await storedState({ store });
    const result = await run(store);
    const after = await storedState({ store });

    expect(byChannel(result.unreadable)).toEqual([
      { channel: 'child-1', reason: 'parent_unreadable' },
      { channel: 'cmd-1', reason: 'parent_unreadable' },
      { channel: 'grand-1', reason: 'parent_unreadable' },
      { channel: 'parent-1', reason: 'not_numbered' },
    ]);

    const family = Object.keys(damagedFamily());

    expect(ofChannels({ state: after, channels: family })).toEqual(
      ofChannels({ state: before, channels: family }),
    );
    expect(ofChannels({ state: after, channels: family }).kept).toEqual([]);

    expect(result.migrated.toSorted()).toEqual(['kid-1', 'main-1']);
    expect(result.rewritten).toEqual(['kid-1']);
    expect(logIn({ state: after, channel: 'kid-1' })[0]).toMatchObject({
      format: 1,
      spawnedAt: { channel: 'main-1', cursor: 's1' },
    });
  });

  it('migrate with their parent, each link naming the right entry, once the parent is repaired', async () => {
    const store = await storeOf({ ...damagedFamily(), ...healthySubtree() });

    await run(store);

    // The log is repaired: the same conversation, with a readable log in place of the damaged one.
    const { logs } = await storedState({ store });
    const repaired = await storeOf({
      ...logs,
      'parent-1': readableLog({ channel: 'parent-1' }),
    });
    const result = await run(repaired);
    const after = await storedState({ store: repaired });

    expect(result.unreadable).toEqual([]);
    expect(result.migrated.toSorted()).toEqual(['child-1', 'grand-1', 'parent-1']);
    expect(result.rewritten.toSorted()).toEqual(['child-1', 'cmd-1', 'grand-1']);

    const named = (channel: string) => {
      const position = spawnedAtPositionSchema.parse(
        logIn({ state: after, channel })[0]?.spawnedAt,
      );

      return logIn({ state: after, channel: position.channel }).find(
        (entry) => entry.cursor === position.cursor,
      );
    };

    for (const channel of ['child-1', 'cmd-1']) {
      expect(logIn({ state: after, channel })[0]).toMatchObject({
        spawnedAt: { channel: 'parent-1', cursor: 's1' },
      });
    }

    expect(logIn({ state: after, channel: 'grand-1' })[0]).toMatchObject({
      spawnedAt: { channel: 'child-1', cursor: 's1' },
    });
    expect(named('child-1')?.type).toBe('event');
    expect(named('grand-1')?.type).toBe('event');
  });
});

describe('a spawnedAt chain that loops', () => {
  it('does not hang, and leaves every channel on or below the loop as it is', async () => {
    const store = await storeOf({
      ...healthySubtree(),
      'loop-a': childLog({ channel: 'loop-a', spawnedAt: { channel: 'loop-b', cursor: 's2' } }),
      'loop-b': childLog({ channel: 'loop-b', spawnedAt: { channel: 'loop-a', cursor: 's2' } }),
      'self-1': childLog({ channel: 'self-1', spawnedAt: { channel: 'self-1', cursor: 's2' } }),
      'tail-1': childLog({ channel: 'tail-1', spawnedAt: { channel: 'loop-a', cursor: 's2' } }),
    });
    const before = await storedState({ store });
    const result = await run(store);
    const after = await storedState({ store });
    const held = ['loop-a', 'loop-b', 'self-1', 'tail-1'];

    expect(byChannel(result.unreadable)).toEqual(
      held.map((channel) => ({ channel, reason: 'parent_unreadable' })),
    );

    for (const channel of held) {
      expect(logIn({ state: after, channel })).toEqual(logIn({ state: before, channel }));
    }

    expect(result.migrated.toSorted()).toEqual(['kid-1', 'main-1']);
  });
});
