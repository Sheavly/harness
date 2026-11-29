import { describe, expect, it } from 'vitest';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { agentLog, ev, turnEnd } from '../../testing/channel-log.fake.js';
import { logIn, storedState } from '../../testing/earlier-conversation.fake.js';
import { loopBody } from '../../testing/loop-events.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import { AgentChannelMigration } from '../agent-channel-migration.service.js';
import type { UnreadableChannel } from '../migration.types.js';
import { spawnedAtPositionSchema } from '../migration.validator.js';

type Position = { channel: string; cursor: string };

const id = conversationId;

const run = async (store: MemoryConversationStore) =>
  new AgentChannelMigration({ store, id }).run();

/** A readable agent log of three entries after `opened`: a start, a turn end (`s2`) and a result. */
const readableLog = (params: { channel: string; spawnedAt?: Position }): ChannelEntry[] => {
  const { channel, spawnedAt } = params;

  return agentLog([
    ev(loopBody.toolStarted('a')),
    ev(turnEnd(1)),
    ev(loopBody.toolResult('a')),
  ]).map((entry, index) => ({
    ...entry,
    channel,
    ...(index === 0 && { node: { id: channel, kind: 'agent' } }),
    ...(index === 0 && spawnedAt && { spawnedAt }),
  }));
};

/** An agent log that names its parent and is cut off at its turn end, so `s2` is that entry. */
const childLog = (params: { channel: string; spawnedAt: Position }): ChannelEntry[] =>
  readableLog(params).slice(0, 3);

/** A log the transform cannot read: it is numbered with bytes. */
const damagedLog = (channel: string): ChannelEntry[] => [
  { channel, cursor: 'b0', at: 1, type: 'opened', node: { id: channel, kind: 'agent' } },
  { channel, cursor: 'b5', at: 2, type: 'closed' },
];

const commandLog = (params: { channel: string; spawnedAt: Position }): ChannelEntry[] => [
  {
    channel: params.channel,
    cursor: 'b0',
    at: 1,
    type: 'opened',
    node: { id: params.channel, kind: 'command' },
    spawnedAt: params.spawnedAt,
  },
];

async function storeOf(logs: Record<string, ChannelEntry[]>) {
  const store = new MemoryConversationStore();

  for (const [channel, entries] of Object.entries(logs)) {
    for (const entry of entries) await store.channel({ id, channel }).append(entry);
  }

  return store;
}

const byChannel = (reports: UnreadableChannel[]) =>
  reports.toSorted((left, right) => left.channel.localeCompare(right.channel));

/** A conversation whose `parent-1` cannot be read, with a child, a grandchild and a command below it. */
const damagedFamily = () => ({
  'parent-1': damagedLog('parent-1'),
  'child-1': childLog({ channel: 'child-1', spawnedAt: { channel: 'parent-1', cursor: 's2' } }),
  'grand-1': childLog({ channel: 'grand-1', spawnedAt: { channel: 'child-1', cursor: 's2' } }),
  'cmd-1': commandLog({ channel: 'cmd-1', spawnedAt: { channel: 'parent-1', cursor: 's2' } }),
});

/** The healthy subtree: a main agent and a child that names its turn end. */
const healthySubtree = () => ({
  'main-1': readableLog({ channel: 'main-1' }),
  'kid-1': childLog({ channel: 'kid-1', spawnedAt: { channel: 'main-1', cursor: 's2' } }),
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

    for (const channel of Object.keys(damagedFamily())) {
      expect(logIn({ state: after, channel })).toEqual(logIn({ state: before, channel }));
      expect(after.originals).not.toContain(channel);
    }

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
