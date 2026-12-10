import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { startControlledTask } from '../../testing/controlled-task.fake.js';
import { reopenedWithWriters } from '../../testing/reopened-writers.fake.js';
import { readChannel, shapeOf } from '../../testing/stored-channels.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import { treeConversation, treeEntriesOf } from '../../testing/tree-conversation.fake.js';
import { NodeChannelWriter } from '../node-channel-writer.service.js';
import type { ChannelEvent } from '../nodes.types.js';

const CALL = callIdSchema.parse('call_1');

useFixedClock();

/**
 * A conversation a process left: a main agent and a sub-agent of it, each running, or each idle
 * after a run that completed.
 */
function leftBehind(params: { running: boolean }) {
  const world = treeConversation();
  const child = world.sessions.startChild({
    parentId: world.main.id,
    startedByCall: CALL,
    title: 'Reader',
  });

  if (!params.running) {
    world.sessions.idle({ id: child.id, outcome: 'completed' });
    world.sessions.idle({ id: world.main.id, outcome: 'completed' });
  }

  return { world, child, node: world.nodeOf(child.id), mainNode: world.nodeOf(world.main.id) };
}

/** The same conversation, with a service the main agent started, which goes on running. */
async function leftBehindWithService() {
  const left = leftBehind({ running: true });

  startControlledTask({
    tasks: left.world.tasks,
    sessionId: left.world.main.id,
    callId: CALL,
    backgroundKind: 'service',
    command: 'npm run dev',
  });
  await left.world.tree.flush();

  return left;
}

const channelOf = (params: { store: Parameters<typeof readChannel>[0]['store']; node: string }) =>
  readChannel({ store: params.store, id: conversationId, channel: params.node });

/** Reads where the stored agent channels of `nodes` stand, as a reopen does. */
const readAgents = (params: { world: ReturnType<typeof leftBehind>['world']; nodes: NodeId[] }) =>
  NodeChannelWriter.readStoredAgents({
    store: params.world.store,
    id: conversationId,
    nodes: params.nodes,
  });

/** Starts a second sub-agent of the reopened main agent and returns its node, once written. */
async function startSecondChild(back: Awaited<ReturnType<typeof reopenedWithWriters>>) {
  // Only a running session starts a sub-agent: its next prompt began.
  back.sessions.resume(back.main.id);

  const second = back.sessions.startChild({
    parentId: back.main.id,
    startedByCall: callIdSchema.parse('call_2'),
    title: 'Second',
  });

  await back.writer.flush();

  return back.sessions.nodeIdOf(second.id) ?? '';
}

describe('the channel of an agent a reopened conversation goes on with', () => {
  it('is gone on from, with no second opening: an agent cut off while it ran says so with one update, under the node it had', async () => {
    const { world, child, node } = leftBehind({ running: true });

    await world.writer.flush();
    expect(shapeOf(await channelOf({ store: world.store, node }))).toEqual(['opened s0']);

    const back = await reopenedWithWriters(world);

    await back.writer.flush();

    const entries = await channelOf({ store: back.store, node });

    expect(back.sessions.nodeIdOf(child.id)).toBe(node);
    expect(shapeOf(entries)).toEqual(['opened s0', 'updated s1']);
    expect(entries[1]).toMatchObject({
      node: { id: node, state: 'idle', lastOutcome: 'interrupted' },
    });
    expect(back.failures).toEqual([]);
  });

  it('writes nothing for an agent that is as it was left, and nothing again at the next reopen', async () => {
    const { world, node, mainNode } = leftBehind({ running: false });

    await world.writer.flush();
    await world.tree.flush();

    const stored = {
      child: await channelOf({ store: world.store, node }),
      main: await channelOf({ store: world.store, node: mainNode }),
      tree: await treeEntriesOf(world),
    };
    const first = await reopenedWithWriters(world);
    const second = await reopenedWithWriters(first);

    await second.writer.flush();
    await second.tree.flush();

    expect(await channelOf({ store: world.store, node })).toEqual(stored.child);
    expect(await channelOf({ store: world.store, node: mainNode })).toEqual(stored.main);
    expect(await treeEntriesOf(second)).toEqual(stored.tree);
    expect(second.failures).toEqual([]);
  });

  it('numbers what comes after the newest entry it holds, and tells followers the ordinals of the store', async () => {
    const { world, child, node } = leftBehind({ running: false });

    await world.writer.flush();

    const back = await reopenedWithWriters(world);
    const heard: ChannelEvent[] = [];

    back.writer.follow({ channel: node, listener: (event) => heard.push(event) });
    back.sessions.resume(child.id);
    back.sessions.idle({ id: child.id, outcome: 'completed' });
    await back.writer.flush();

    expect(shapeOf(await channelOf({ store: back.store, node }))).toEqual([
      'opened s0',
      'updated s1',
      'updated s2',
      'updated s3',
    ]);
    expect(
      heard.map((event) =>
        event.type === 'stored' ? `${event.entry.cursor} #${String(event.ordinal)}` : event.type,
      ),
    ).toEqual(['s2 #2', 's3 #3']);
  });

  it('links a sub-agent started after the reopen to the newest entry its parent’s channel holds', async () => {
    const { world, mainNode } = leftBehind({ running: false });

    await world.writer.flush();

    const back = await reopenedWithWriters(world);
    const secondNode = await startSecondChild(back);
    const started = await channelOf({ store: back.store, node: secondNode });
    const mainEntries = await channelOf({ store: back.store, node: mainNode });

    expect(secondNode).not.toBe('');
    expect(shapeOf(mainEntries)).toEqual(['opened s0', 'updated s1', 'updated s2']);
    expect(started[0]).toMatchObject({ spawnedAt: { channel: mainNode, cursor: 's2' } });
    expect(back.failures).toEqual([]);
  });

  it('is not written when it cannot be gone on from: it ends in closed, the failure is told once and the others are written', async () => {
    const { world, child, node, mainNode } = leftBehind({ running: false });

    await world.writer.flush();
    await world.store
      .channel({ id: conversationId, channel: node })
      .append({ channel: node, cursor: 's2', at: 1, type: 'closed', state: 'lost' });

    const back = await reopenedWithWriters(world);

    back.sessions.resume(child.id);
    back.sessions.resume(back.main.id);
    await back.writer.flush();

    expect(back.resumedAgents.get(node)).toMatchObject({ failure: { reason: 'invalid' } });
    expect(back.writer.writing(node)).toBe(false);
    expect(back.failures).toHaveLength(1);
    expect(shapeOf(await channelOf({ store: back.store, node }))).toEqual([
      'opened s0',
      'updated s1',
      'closed s2',
    ]);
    expect(back.writer.writing(mainNode)).toBe(true);
  });
});

describe('the channel of an agent restored under its stored id with nothing read for it', () => {
  it('is never opened again: nothing is written to it and the refusal is told once', async () => {
    const { world, child, node } = leftBehind({ running: false });

    await world.writer.flush();

    const stored = await channelOf({ store: world.store, node });
    const back = await reopenedWithWriters(world, { unreadChannels: [node] });

    back.sessions.resume(child.id);
    await back.writer.flush();

    expect(back.sessions.nodeIdOf(child.id)).toBe(node);
    expect(back.writer.writing(node)).toBe(false);
    expect(back.failures).toHaveLength(1);
    expect(back.failures[0]).toMatchObject({ reason: 'invalid' });
    expect(back.failures[0]?.message).toContain('was not read');
    expect(await channelOf({ store: back.store, node })).toEqual(stored);
  });

  it('does not stop a brand-new node, which opens its channel as usual', async () => {
    const { world, node } = leftBehind({ running: false });

    await world.writer.flush();

    const back = await reopenedWithWriters(world, { unreadChannels: [node] });
    const secondNode = await startSecondChild(back);

    expect(back.writer.writing(secondNode)).toBe(true);
    expect(shapeOf(await channelOf({ store: back.store, node: secondNode }))).toEqual([
      'opened s0',
    ]);
  });
});

describe('a second reopen with no stored tree to compare with', () => {
  it('writes nothing to an agent channel: it compares with what the channel itself last stored', async () => {
    const { world, node, mainNode } = leftBehind({ running: true });
    const first = await reopenedWithWriters(world);

    await first.writer.flush();
    await first.tree.flush();

    const stored = {
      child: await channelOf({ store: first.store, node }),
      main: await channelOf({ store: first.store, node: mainNode }),
    };
    const second = await reopenedWithWriters(first, { treeUnread: true });

    await second.writer.flush();

    expect(shapeOf(stored.child)).toEqual(['opened s0', 'updated s1']);
    expect(await channelOf({ store: second.store, node })).toEqual(stored.child);
    expect(await channelOf({ store: second.store, node: mainNode })).toEqual(stored.main);
  });
});

describe('reading where the stored agent channels stand', () => {
  it('says the position of the next entry, how many it holds, the newest cursor and the agent its newest opened or updated entry holds, found in the tail, without reading the channel', async () => {
    const { world, node } = leftBehind({ running: false });

    await world.writer.flush();

    const read = await readAgents({ world, nodes: [node] });

    expect(read.get(node)).toMatchObject({
      next: 2,
      written: 2,
      stored: 's1',
      node: { id: node, state: 'idle', lastOutcome: 'completed' },
    });
  });

  it('says a channel that holds nothing cannot be gone on from', async () => {
    const { world } = leftBehind({ running: false });
    const nobody = nodeIdSchema.parse('a99');
    const read = await readAgents({ world, nodes: [nobody] });

    expect(read.get(nobody)).toMatchObject({ failure: { reason: 'invalid' } });
  });
});

describe('the tree channel of a conversation that goes on with its agents', () => {
  it('closes as lost only what the process took with it: an agent that is gone on with is told as an update', async () => {
    const { world, child, node, mainNode } = await leftBehindWithService();
    const stored = shapeOf(await treeEntriesOf(world));
    const back = await reopenedWithWriters(world);
    const entries = await treeEntriesOf(back);

    expect(stored).toEqual(['opened s0', 'node_opened s1', 'node_opened s2', 'node_opened s3']);
    expect(shapeOf(entries.slice(stored.length))).toEqual([
      'node_closed s4',
      'server_restarted s5',
      'node_updated s6',
      'node_updated s7',
    ]);
    expect(entries[4]).toMatchObject({ node: { kind: 'service', state: 'lost' } });
    expect(entries[5]).toMatchObject({ lostNodeCount: 1, lostNodes: [{ kind: 'service' }] });
    expect(entries[6]).toMatchObject({
      node: { id: mainNode, state: 'idle', lastOutcome: 'interrupted' },
    });
    expect(entries[7]).toMatchObject({
      node: { id: node, state: 'idle', lastOutcome: 'interrupted' },
    });
    expect(back.sessions.nodeIdOf(child.id)).toBe(node);
    expect(back.lost.closed).toHaveLength(1);
    expect(back.lost.closed).not.toContain(node);
    expect(back.lost.closed).not.toContain(mainNode);
  });

  it('has a snapshot whose agents are the ones it goes on with, open, and a service that was lost', async () => {
    const { world } = await leftBehindWithService();
    const back = await reopenedWithWriters(world);
    const snapshot = await back.tree.snapshot();

    expect(snapshot.nodes.map(({ kind, state }) => `${kind} ${state}`)).toEqual([
      'agent idle',
      'agent idle',
      'service lost',
    ]);
  });

  it('is told no restart when every agent was open and nothing else was', async () => {
    const { world } = leftBehind({ running: false });

    await world.tree.flush();

    const back = await reopenedWithWriters(world);

    expect((await treeEntriesOf(back)).map(({ type }) => type)).not.toContain('server_restarted');
  });
});
