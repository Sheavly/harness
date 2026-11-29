import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { agentLog, ev } from '../../testing/channel-log.fake.js';
import { loopBody } from '../../testing/loop-events.fake.js';
import {
  copyOf,
  earlierConversation,
  logIn,
  normalizedState,
  storedState,
} from '../../testing/earlier-conversation.fake.js';
import {
  countingStore,
  cutShortStore,
  generatedStore,
  refusingStore,
} from '../../testing/flaky-migration.fake.js';
import { itemWorld, publishItem } from '../../testing/item-world.fake.js';
import { messageCompleted } from '../../testing/item-events.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import { AgentChannelMigration } from '../agent-channel-migration.service.js';

const id = conversationId;

const run = async (store: ConstructorParameters<typeof AgentChannelMigration>[0]['store']) =>
  new AgentChannelMigration({ store, id }).run();

const agentOpened = (params: {
  channel: string;
  spawnedAt?: { channel: string; cursor: string };
}) => ({
  channel: params.channel,
  cursor: 's0',
  at: 1,
  type: 'opened',
  node: { id: params.channel, kind: 'agent' },
  ...(params.spawnedAt && { spawnedAt: params.spawnedAt }),
});

/** Stores `entries` as the channel `channel`. */
async function put(params: {
  store: MemoryConversationStore;
  channel: string;
  entries: ChannelEntry[];
}) {
  for (const entry of params.entries) {
    await params.store.channel({ id, channel: params.channel }).append(entry);
  }
}

describe('a conversation that is migrated once', () => {
  it('finds nothing to do the second time, and changes nothing', async () => {
    const { store } = await earlierConversation();

    await run(store);

    const settled = await storedState({ store });
    const again = await run(store);

    expect(again).toEqual({
      migrated: [],
      rewritten: [],
      unreadable: [],
      dropped: {
        invalid_event: 0,
        unplaced_stub: 0,
        text_stub: 0,
        reasoning_stub: 0,
        item_refused: 0,
      },
      unmapped: { malformed: 0, other_kind: 0, past_end: 0 },
      redone: false,
    });
    expect(await storedState({ store })).toEqual(settled);
  });

  it('costs one read of the first entry of each channel when there is nothing to do', async () => {
    const world = await earlierConversation();

    await run(world.store);

    const counted = countingStore({ store: world.store });
    const channels = await world.store.channels(id);

    await run(counted);

    expect(counted.counts.replaced).toBe(0);
    expect(Object.keys(counted.counts.reads).toSorted()).toEqual(
      channels.filter((channel) => channel !== 'tree' && channel !== 'usage').toSorted(),
    );
    expect(Object.values(counted.counts.reads).every((reads) => reads === 1)).toBe(true);
    expect(Object.values(counted.counts.pulled).every((pulled) => pulled === 1)).toBe(true);
  });

  it('does nothing, and makes no marker, for a conversation with no agent channel', async () => {
    const store = new MemoryConversationStore();

    await put({
      store,
      channel: 'tree',
      entries: [{ channel: 'tree', cursor: 's0', at: 1, type: 'opened' }],
    });
    await put({
      store,
      channel: 'cmd-1',
      entries: [
        {
          channel: 'cmd-1',
          cursor: 'b0',
          at: 1,
          type: 'opened',
          node: { id: 'cmd-1', kind: 'command' },
        },
      ],
    });

    const before = await storedState({ store });

    expect((await run(store)).migrated).toEqual([]);
    expect(await storedState({ store })).toEqual(before);
  });

  it('leaves a channel that already names its form as it is', async () => {
    const world = itemWorld();

    publishItem({ world, event: messageCompleted(1, 'Hi') });
    await world.writer.flush();

    const before = await storedState({ store: world.store });
    const result = await run(world.store);

    expect(result.migrated).toEqual([]);
    expect(result.unreadable).toEqual([]);
    expect(await storedState({ store: world.store })).toEqual(before);
  });
});

describe('a channel that cannot be migrated', () => {
  /** The conversation, with an agent channel that is not numbered, a child of it, and a child past its parent's end. */
  async function withDamage() {
    const world = await earlierConversation();
    const stray = agentOpened({
      channel: 'stray-1',
      spawnedAt: { channel: world.channels.main, cursor: 's9999' },
    });

    await put({
      store: world.store,
      channel: 'broken-1',
      entries: [
        { ...agentOpened({ channel: 'broken-1' }), cursor: 'b0' },
        { channel: 'broken-1', cursor: 'b5', at: 2, type: 'closed' },
      ],
    });
    await put({
      store: world.store,
      channel: 'orphan-1',
      entries: [
        agentOpened({ channel: 'orphan-1', spawnedAt: { channel: 'broken-1', cursor: 'b0' } }),
      ],
    });
    await put({ store: world.store, channel: 'stray-1', entries: [stray] });

    return world;
  }

  /** The damaged conversation, as it was stored, what the migration reported, and as it is now. */
  async function migrateDamaged() {
    const world = await withDamage();
    const before = await storedState({ store: world.store });
    const result = await run(world.store);
    const after = await storedState({ store: world.store });

    return { world, before, result, after };
  }

  it('stays in the earlier form and is reported, and the others are migrated', async () => {
    const { world, before, result, after } = await migrateDamaged();

    expect(result.unreadable).toEqual([
      { channel: 'broken-1', reason: 'not_numbered' },
      { channel: 'orphan-1', reason: 'parent_unreadable' },
    ]);
    expect(result.migrated).toContain(world.channels.main);
    expect(result.migrated).not.toContain('broken-1');
    expect(logIn({ state: after, channel: 'broken-1' })).toEqual(
      logIn({ state: before, channel: 'broken-1' }),
    );
    expect(after.originals).not.toContain('broken-1');
  });

  it('leaves a child of such a channel whole, and the link of one that names a position past its parent’s end as it was', async () => {
    const { world, before, result, after } = await migrateDamaged();

    expect(logIn({ state: after, channel: 'orphan-1' })).toEqual(
      logIn({ state: before, channel: 'orphan-1' }),
    );
    expect(logIn({ state: after, channel: 'stray-1' })[0]).toMatchObject({
      format: 1,
      spawnedAt: { channel: world.channels.main, cursor: 's9999' },
    });
    expect(result.rewritten).not.toContain('stray-1');
    expect(result.unmapped).toEqual({ malformed: 0, other_kind: 0, past_end: 1 });
  });

  it('is reported again by the next run, which changes nothing', async () => {
    const world = await withDamage();

    await run(world.store);

    const settled = await storedState({ store: world.store });
    const again = await run(world.store);

    expect(again.unreadable).toEqual([
      { channel: 'broken-1', reason: 'not_numbered' },
      { channel: 'orphan-1', reason: 'parent_unreadable' },
    ]);
    expect(again.migrated).toEqual([]);
    expect(await storedState({ store: world.store })).toEqual(settled);
  });
});

describe('a migration that fails', () => {
  it('is refused with the store’s error and leaves everything as it was', async () => {
    const world = await earlierConversation();
    const before = await storedState({ store: world.store });
    const store = refusingStore({
      store: world.store,
      error: new StoreError({ reason: 'quota', message: 'A new log is past its size' }),
    });

    await expect(run(store)).rejects.toMatchObject({ name: 'StoreError', reason: 'quota' });
    expect(await storedState({ store: world.store })).toEqual(before);
    expect(before.originals).toEqual([]);

    // The same conversation migrates when the store takes it.
    expect((await run(world.store)).migrated).toHaveLength(3);
  });

  it('is redone from the originals when it stopped halfway, and ends as a clean run does', async () => {
    const world = await earlierConversation();
    const clean = await copyOf(world.store);
    const cut = cutShortStore({ store: world.store });

    await run(clean);
    await expect(run(cut)).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });

    // The first channel is moved and the rest are not: a mix of both forms, and a marker.
    expect(await cut.migrateChannels(id).unfinished()).toBe(true);

    const redone = await run(cut);

    expect(redone.redone).toBe(true);
    expect(redone.migrated.toSorted()).toEqual(
      [world.channels.main, world.channels.reader, world.channels.writer].toSorted(),
    );
    expect(await cut.migrateChannels(id).unfinished()).toBe(false);
    expect(normalizedState(await storedState({ store: world.store }))).toEqual(
      normalizedState(await storedState({ store: clean })),
    );

    // And a third time there is nothing to do.
    const settled = await storedState({ store: world.store });

    expect((await run(cut)).redone).toBe(false);
    expect(await storedState({ store: world.store })).toEqual(settled);
  });
});

describe('a second run that was cut short, after an earlier one finished', () => {
  it('is redone for the channels it began with, and leaves the channel an earlier run migrated as it is', async () => {
    const world = await earlierConversation();

    await run(world.store);

    const kept = world.channels.main;
    const late = 'late-1';
    const entries = agentLog([ev(loopBody.text('late'))]).map((entry) => ({
      ...entry,
      channel: late,
      ...(entry.type === 'opened' && { node: { id: late, kind: 'agent' } }),
    }));

    await put({ store: world.store, channel: late, entries });

    const before = logIn({ state: await storedState({ store: world.store }), channel: kept });
    const cut = cutShortStore({ store: world.store });

    await expect(run(cut)).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(await cut.migrateChannels(id).pending()).toEqual([late]);

    const redone = await run(cut);
    const after = await storedState({ store: world.store });

    expect(redone).toMatchObject({ redone: true, migrated: [late] });
    expect(await cut.migrateChannels(id).pending()).toEqual([]);
    expect(logIn({ state: after, channel: kept })).toEqual(before);
    expect(logIn({ state: after, channel: late })[0]).toMatchObject({ format: 1 });
    expect(after.originals).toContain(late);
  });
});

describe('a channel of 100,000 entries', () => {
  it('is migrated entry by entry: every entry goes through and none is lost', async () => {
    const { store, received } = generatedStore({ channel: 'long-1', entries: 100_000 });
    const result = await run(store);

    expect(result.migrated).toEqual(['long-1']);
    expect(received).toEqual([{ channel: 'long-1', count: 100_001, lastCursor: 's100000' }]);
  });
});
