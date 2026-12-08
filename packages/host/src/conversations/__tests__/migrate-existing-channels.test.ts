import { describe, expect, it } from 'vitest';
import { now } from '@sheavly/core/clock/clock.helper';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { TreeChannelWriter } from '@sheavly/runtime/nodes/tree-channel-writer.service';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { seedRecordedStream, streamEntryAt } from '../../testing/legacy-stream-recording.fake.js';
import { treelessCopyOf } from '../../testing/restore-stores.fake.js';
import { nativeConversation } from '../../testing/restore-world.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';
import { channelsOf, treelessWorld } from '../../testing/treeless-world.fake.js';
import { observeBothRestores } from '../restore-compare.helper.js';
import { compareRestores } from '../restore-compare.utils.js';

async function treeOf(params: { store: ConversationStore; id: ConversationId }) {
  const entries = await readChannel({ ...params, channel: 'tree' });

  return entries.map((entry) => treeChannelEntrySchema.parse(entry));
}

/** The sessions of `id` restored from its stream and from its channels, and how they compare. */
async function comparedRestores(params: { store: ConversationStore; id: ConversationId }) {
  const seen = await observeBothRestores({ ...params, at: now() });

  return { ...seen, comparison: compareRestores({ from: seen.stream, to: seen.channels }) };
}

describe('migrating a conversation that has agent channels and no tree', () => {
  useFixedClock();

  it('gives it a tree from the stream and its channels: the sub-agents closed with their session, the releases', async () => {
    const { id, store, conversations, problems } = await treelessWorld();

    expect(await store.channels(id)).not.toContain('tree');
    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });

    const tree = await TreeChannelWriter.readStored({ store, id });

    if (!tree || 'failure' in tree) throw new Error('the migration left no tree to read');

    const agents = tree.agents.map(({ title, parent, state, sessionId }) => ({
      title,
      root: parent === undefined,
      state,
      session: sessionId !== undefined,
    }));

    expect(
      agents.filter(({ root }) => !root).toSorted((a, b) => a.title.localeCompare(b.title)),
    ).toEqual([
      { title: 'failed', root: false, state: 'failed', session: true },
      { title: 'released', root: false, state: 'completed', session: true },
      { title: 'released child', root: false, state: 'completed', session: true },
      { title: 'settled', root: false, state: 'completed', session: true },
    ]);
    expect(agents.filter(({ root }) => root)).toHaveLength(1);
    expect(tree.released).toHaveLength(2);
    expect((await treeOf({ store, id })).map(({ type }) => type)).toEqual([
      'opened',
      ...Array.from({ length: 5 }, () => 'node_closed'),
      'session_released',
      'session_released',
    ]);
    expect(problems.map(({ kind }) => kind)).toEqual([
      'pre_channel_started',
      'pre_channel_migrated',
    ]);
  });

  it('names each node by the channel that holds its work, so the sessions restore from the channels as from the stream', async () => {
    const { id, store, conversations } = await treelessWorld();
    const channels = await store.channels(id);

    await conversations.migrateStored(id);

    const tree = await TreeChannelWriter.readStored({ store, id });

    if (!tree || 'failure' in tree) throw new Error('the migration left no tree to read');

    expect(tree.agents.every(({ id: node }) => channels.includes(node))).toBe(true);

    const { comparison, logs } = await comparedRestores({ store, id });

    expect(comparison.differing).toEqual([]);
    expect(comparison.counts).toMatchObject({ released: 2, lastTokens: 3, owed: 3 });
    expect(logs.channels.gaps).toBeUndefined();
  });

  it('changes none of the channels, byte for byte, and adds one: the tree', async () => {
    const { id, store, conversations } = await treelessWorld({ nested: true });
    const before = await channelsOf({ store, id });
    const names = await store.channels(id);

    await conversations.migrateStored(id);

    expect(await channelsOf({ store, id })).toBe(before);
    expect((await store.channels(id)).toSorted()).toEqual([...names, 'tree'].toSorted());
  });

  it('is done once: a second migration answers has_channels and the tree stays as it was', async () => {
    const { id, store, conversations } = await treelessWorld();

    await conversations.migrateStored(id);

    const first = await treeOf({ store, id });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    expect(await treeOf({ store, id })).toEqual(first);
    expect(store.adds).toBe(1);
  });

  it('nests the sub-agents of sub-agents under their parents, a parent before its children', async () => {
    const { id, store, conversations } = await treelessWorld({ nested: true });

    await conversations.migrateStored(id);

    const nodes = (await treeOf({ store, id })).flatMap((entry) =>
      entry.type === 'node_closed' ? [entry.node] : [],
    );
    const titleOf = new Map(nodes.map((node) => [node.id, node.title]));
    const parents = nodes.map((node) => [
      node.title,
      node.parent === undefined ? '' : titleOf.get(node.parent),
    ]);

    expect(parents.toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['failed', 'first'],
      ['first', ''],
      ['released', 'first'],
      ['released child', 'released'],
      ['settled', 'first'],
      ['settled child', 'settled'],
    ]);
    // A node comes after the one it hangs from.
    expect(
      nodes.every(
        (node, index) =>
          nodes.slice(0, index).some(({ id: seen }) => seen === node.parent) ||
          node.parent === undefined,
      ),
    ).toBe(true);
    expect((await comparedRestores({ store, id })).comparison.differing).toEqual([]);
  });

  it('closes what the process left open as lost, as a reopen does', async () => {
    const { id, store, conversations } = await treelessWorld({ crashed: true });

    await conversations.migrateStored(id);

    const states = (await treeOf({ store, id })).flatMap((entry) =>
      entry.type === 'node_closed' ? [[entry.node.title, entry.node.state]] : [],
    );

    expect(states).toContainEqual(['open', 'lost']);
    expect(states).toContainEqual(['open child', 'lost']);
    expect((await comparedRestores({ store, id })).comparison.differing).toEqual([]);
  });

  it('gives a conversation of the main agent alone its tree, with that agent', async () => {
    const kept = new MemoryConversationStore();
    const source = await ranOnePrompt(kept);

    await source.conversations.close(source.id);
    await seedRecordedStream({ store: kept, id: source.id });

    const store = await treelessCopyOf({ source: kept, id: source.id });
    const { conversations } = scriptedConversations({ store, replies: [say('again')] });
    const { id } = source;

    expect((await store.channels(id)).toSorted()).toEqual(['a1', 'usage', 'views']);
    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });

    const tree = await treeOf({ store, id });

    expect(tree.map(({ type }) => type)).toEqual(['opened', 'node_closed']);
    expect((await comparedRestores({ store, id })).comparison.differing).toEqual([]);
  });
});

describe('what a migration of a conversation that has agent channels leaves alone', () => {
  useFixedClock();

  it('is a conversation that has a tree, entry for entry', async () => {
    const { id, store, conversations } = await nativeConversation({ crashed: true });

    await conversations.close(id);

    const before = await treeOf({ store, id });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    expect(await treeOf({ store, id })).toEqual(before);
  });

  it('is its channels when its stream cannot be read: it fails with a reason and writes no tree', async () => {
    const { id, store, conversations, problems } = await treelessWorld();
    const before = await channelsOf({ store, id });

    store.seedStream({ id, entries: [streamEntryAt(0), streamEntryAt(5)] });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'failed', reason: 'failed' });
    expect(await store.channels(id)).not.toContain('tree');
    expect(await channelsOf({ store, id })).toBe(before);
    expect(problems.map(({ kind }) => kind)).toEqual(['pre_channel_started', 'pre_channel_failed']);
  });

  it('is its channels when the store refuses the tree: it fails, writes none, and a later migration adds it', async () => {
    const { id, store, conversations } = await treelessWorld();
    const before = await channelsOf({ store, id });

    store.refuse = new TypeError('refused');

    expect(await conversations.migrateStored(id)).toEqual({
      outcome: 'failed',
      reason: 'unexpected',
    });
    expect(await store.channels(id)).not.toContain('tree');
    expect(await channelsOf({ store, id })).toBe(before);

    store.refuse = undefined;

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
    expect(await store.channels(id)).toContain('tree');
  });

  it('is nothing at all when its stream has no entry', async () => {
    const { id, store, conversations } = await treelessWorld();

    store.seedStream({ id, entries: [] });

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    expect(store.adds).toBe(0);
  });

  it('is refused for a live conversation: the migration does not run under it', async () => {
    const { id, conversations, store } = await treelessWorld();
    const reopening = conversations.reopen(id);

    await expect(conversations.migrateStored(id)).rejects.toMatchObject({
      reason: 'conversation_live',
    });
    await reopening;
    expect(store.adds).toBeLessThanOrEqual(1);
  });
});

describe('the progress of a migration that adds a tree', () => {
  useFixedClock();

  it('is writing with one channel to write, and idle after', async () => {
    const { id, store, conversations } = await treelessWorld();
    const written: unknown[] = [];

    store.afterChannel = async () => {
      written.push(await conversations.migrationProgress(id));
    };

    await conversations.migrateStored(id);

    expect(written).toEqual([{ state: 'running', phase: 'writing', done: 1, total: 1 }]);
    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });
  });
});

describe('a reopen of a conversation that has agent channels and no tree', () => {
  useFixedClock();

  it('gives it the tree first, so it restores its sessions from the channels with nothing lost', async () => {
    const { id, store, conversations, problems } = await treelessWorld();

    await conversations.reopen(id);

    const { sessions } = conversations.get(id).harness;

    expect(sessions.list().map(({ title }) => title)).toEqual(['first', 'settled', 'failed']);
    expect(sessions.releasedStarts()).toHaveLength(2);
    expect(problems.filter(({ kind }) => kind === 'restore_gaps')).toEqual([]);
    expect(problems.map(({ kind }) => kind)).toEqual([
      'pre_channel_started',
      'pre_channel_migrated',
    ]);
    expect(store.adds).toBe(1);
  });
});
