import { describe, expect, it } from 'vitest';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeInfoSchema } from '@sheavly/protocol/node/node.validator';
import { MAX_EXTENSION_DATA_BYTES } from '@sheavly/protocol/extension/extension.constants';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import { conversationId, entriesOf } from '../../testing/stored-conversation.fake.js';
import {
  reopenedTreeConversation,
  treeConversation,
  treeEntriesOf,
} from '../../testing/tree-conversation.fake.js';
import { ConversationOrder } from '../conversation-order.service.js';
import { NodeChannelWriter } from '../node-channel-writer.service.js';
import type { ChannelEvent } from '../nodes.types.js';

useFixedClock();

type World = ReturnType<typeof treeConversation>;

const entryOf = (data: string) => ({
  type: 'notes.progress',
  version: 2,
  data,
  text: `at ${data}`,
});

/** A node of `notes.sync` under the main agent, started with `cursor`. */
function startExtensionNode(params: { world: World; cursor?: 'sequence' | 'byte' }) {
  const { world, cursor = 'sequence' } = params;

  return world.sessions.nodes.open({
    kind: 'notes.sync',
    title: 'Sync',
    parent: world.nodeOf(world.main.id),
    shape: { version: 3, cursor },
  });
}

/** A conversation with a node of `notes.sync` under its main agent. */
function running() {
  const world = treeConversation();

  return { world, node: startExtensionNode({ world }) };
}

/** Whether every stored entry is one the protocol reads, as an entry of a node's channel or of the tree. */
const allOnTheWire = (entries: object[]) =>
  entries.every(
    (entry) =>
      channelEntrySchema.safeParse(entry).success ||
      treeChannelEntrySchema.safeParse(entry).success,
  );

/** Ends `node` as completed and returns what its channel holds once the writes land. */
function endedChannel(params: { world: World; node: { id: NodeId } }) {
  const { world, node } = params;

  world.sessions.nodes.endWork({ id: node.id, state: 'completed' });

  return entriesOf({ world, channel: node.id });
}

/** The extension `notes` writes an entry holding `data` on `node`'s channel. */
function write(params: { world: World; node: { id: NodeId }; data: string }) {
  const { world, node, data } = params;

  world.sessions.nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf(data) });
}

describe('the channel of a node of an extension’s kind', () => {
  it('is opened, each entry the extension wrote, and closed, and every entry is one the protocol reads', async () => {
    const { world, node } = running();

    write({ world, node, data: 'a' });
    write({ world, node, data: 'b' });

    const entries = await endedChannel({ world, node });

    expect(shapeOf(entries)).toEqual([
      'opened s0',
      'notes.progress s1',
      'notes.progress s2',
      'closed s3',
    ]);
    expect(allOnTheWire(entries)).toBe(true);
    expect(entries[0]).toMatchObject({
      node: { kind: 'notes.sync', version: 3, data: {}, text: 'Sync', title: 'Sync' },
      spawnedAt: { channel: world.nodeOf(world.main.id) },
    });
    expect(entries[2]).toMatchObject({
      type: 'notes.progress',
      version: 2,
      data: 'b',
      text: 'at b',
    });
    expect(entries[3]).toMatchObject({ state: 'completed' });
  });

  it('carries only what the host set: no body, no cursor kind, nothing the extension did not set through its checked paths', async () => {
    const { world, node } = running();

    write({ world, node, data: 'a' });

    const [opened, entry] = await entriesOf({ world, channel: node.id });
    const [, , onTree] = await treeEntriesOf(world);

    expect(opened?.node).not.toHaveProperty('body');
    expect(opened?.node).not.toHaveProperty('cursor');
    expect(Object.keys(entry ?? {}).sort()).toEqual(
      ['at', 'channel', 'cursor', 'data', 'order', 'text', 'type', 'version'].sort(),
    );
    expect(onTree?.node).not.toHaveProperty('body');
  });

  it('counts bytes when the kind chose a byte cursor: it opens at b0 and closes at b0, and takes no entry', async () => {
    const world = treeConversation();
    const node = startExtensionNode({ world, cursor: 'byte' });
    const entries = await endedChannel({ world, node });

    expect(shapeOf(entries)).toEqual(['opened b0', 'closed b0']);
    expect(allOnTheWire(entries)).toBe(true);
  });

  it('tells a follower each entry as the store takes it, in order, with its place in the log', async () => {
    const { world, node } = running();
    const heard: ChannelEvent[] = [];

    await world.writer.flush();
    world.writer.follow({ channel: node.id, listener: (event) => heard.push(event) });
    write({ world, node, data: 'a' });
    world.sessions.nodes.endWork({ id: node.id, state: 'completed' });
    await world.writer.flush();

    expect(
      heard.map((event) =>
        event.type === 'stored' ? `${event.entry.type} ${event.ordinal}` : event.type,
      ),
    ).toEqual(['notes.progress 1', 'closed 2']);
  });
});

describe('a node of an extension’s kind on the tree channel', () => {
  it('has the common fields and the version, data and text the protocol requires, and each change is one update', async () => {
    const { world, node } = running();

    world.sessions.nodes.setExtensionFields({
      id: node.id,
      fields: { status: 'half way', data: { done: 5 }, text: 'Half done' },
    });
    world.sessions.nodes.endWork({ id: node.id, state: 'completed' });

    const entries = (await treeEntriesOf(world)).slice(2);

    expect(shapeOf(entries)).toEqual(['node_opened s2', 'node_updated s3', 'node_closed s4']);
    expect(allOnTheWire(entries)).toBe(true);
    expect(entries[0]).toMatchObject({ node: { version: 3, data: {}, text: 'Sync' } });
    expect(entries[1]).toMatchObject({
      node: { status: 'half way', data: { done: 5 }, text: 'Half done' },
    });
    expect(nodeInfoSchema.safeParse(entries[2]?.node).success).toBe(true);
  });

  it('shows the title as the text until the extension sets one, and follows a new title', async () => {
    const { world, node } = running();

    world.sessions.nodes.setExtensionFields({ id: node.id, fields: { title: 'Syncing' } });

    const [, , opened, updated] = await treeEntriesOf(world);

    expect(opened?.node).toMatchObject({ title: 'Sync', text: 'Sync' });
    expect(updated?.node).toMatchObject({ title: 'Syncing', text: 'Syncing' });
  });

  it('does not carry what the extension wrote on its node’s channel', async () => {
    const { world, node } = running();

    write({ world, node, data: 'a' });

    expect(shapeOf(await treeEntriesOf(world))).toEqual([
      'opened s0',
      'node_opened s1',
      'node_opened s2',
    ]);
  });

  it('carries the data whole, the registry holding only a node whose entry fits the tree', async () => {
    const { world, node } = running();
    const data = 'x'.repeat(12_000);

    expect(world.sessions.nodes.extensionFieldsFit({ id: node.id, fields: { data } })).toBe(true);
    world.sessions.nodes.setExtensionFields({ id: node.id, fields: { data } });
    await world.tree.flush();

    const entries = await treeEntriesOf(world);

    expect(entries[3]).toMatchObject({ type: 'node_updated', node: { data, version: 3 } });
    expect(world.treeFailures).toEqual([]);
    expect(treeChannelEntrySchema.safeParse(entries[3]).success).toBe(true);
  });
});

describe('a node of an extension’s kind when the conversation is reopened', () => {
  it('is closed as lost on its channel and on the tree, and both read as the protocol says', async () => {
    const store = new MemoryConversationStore();
    const world = treeConversation({ store });
    const node = startExtensionNode({ world });

    // Set past the registry's fit check, as only a tree stored by another release can hold it: the
    // lost entry is the one place that still cuts `data` to `null`.
    world.sessions.nodes.setExtensionFields({
      id: node.id,
      fields: { data: 'x'.repeat(MAX_EXTENSION_DATA_BYTES - 2) },
    });
    write({ world, node, data: 'a' });
    await world.writer.flush();
    await world.tree.flush();

    const lost = await NodeChannelWriter.closeLost({
      store,
      id: conversationId,
      at: 1,
      order: await ConversationOrder.readStored({ store, id: conversationId }),
    });
    const reopened = await reopenedTreeConversation(store);
    const channel = await entriesOf({ world: reopened, channel: node.id });
    const tree = await treeEntriesOf(reopened);

    expect(lost.closed).toContain(node.id);
    expect(shapeOf(channel)).toEqual(['opened s0', 'notes.progress s1', 'closed s2']);
    expect(channel.at(-1)).toMatchObject({ state: 'lost' });
    expect(allOnTheWire(channel)).toBe(true);
    expect(allOnTheWire(tree)).toBe(true);
    expect(
      tree
        .map((entry) => treeChannelEntrySchema.parse(entry))
        .find((entry) => entry.type === 'node_closed' && entry.node.id === node.id),
    ).toMatchObject({ node: { state: 'lost', version: 3 } });
    expect(reopened.treeFailures).toEqual([]);
  });
});
