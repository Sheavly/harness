import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { reopenedFromChannels } from '../../testing/reopened-conversation.fake.js';
import { entriesOf } from '../../testing/stored-conversation.fake.js';
import { treeConversation, treeEntriesOf } from '../../testing/tree-conversation.fake.js';

const CALL = callIdSchema.parse('call_1');

useFixedClock();

/** A conversation whose sub-agent ended and was released. */
async function releasedChild() {
  const world = treeConversation();
  const child = world.sessions.startChild({
    parentId: world.main.id,
    startedByCall: CALL,
    title: 'Reader',
  });

  const startedAt = world.sessions.get(child.id)?.startedAt;

  world.sessions.end({ id: child.id, state: 'completed' });
  world.sessions.release(child.id);

  return { world, child, startedAt };
}

describe('the session an agent node names', () => {
  it('is on the tree and on the agent’s own channel, for the main agent and a sub-agent', async () => {
    const world = treeConversation();
    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: CALL,
      title: 'Reader',
    });
    const opened = (await treeEntriesOf(world)).filter((entry) => entry.type === 'node_opened');
    const mainNode = world.nodeOf(world.main.id);
    const childNode = world.nodeOf(child.id);

    expect(opened.map((entry) => treeChannelEntrySchema.parse(entry))).toMatchObject([
      { node: { id: mainNode, sessionId: world.main.id } },
      { node: { id: childNode, sessionId: child.id } },
    ]);

    const channel = await entriesOf({ world, channel: childNode });

    expect(channel[0]).toMatchObject({ type: 'opened', node: { sessionId: child.id } });
  });

  it('is on a node a reopen restores, which has a node id of its own', async () => {
    const world = treeConversation();

    world.sessions.idle({ id: world.main.id, outcome: 'completed' });

    const again = await reopenedFromChannels(world);
    const [node] = again.nodes.list();

    expect(node).toMatchObject({ kind: 'agent', sessionId: world.main.id });
    expect(again.restoredMain()?.id).toBe(world.main.id);
  });
});

describe('the release of a session on the tree channel', () => {
  it('is an entry named by the session, with its parent and its start', async () => {
    const { world, child, startedAt } = await releasedChild();
    const entries = await treeEntriesOf(world);
    const released = entries
      .filter((entry) => entry.type === 'session_released')
      .map((entry) => treeChannelEntrySchema.parse(entry));

    expect(released).toMatchObject([
      { sessionId: child.id, parentSessionId: world.main.id, startedAt },
    ]);
  });

  it('comes after the node closed, and leaves the folded tree as the nodes make it', async () => {
    const { world } = await releasedChild();
    const entries = (await treeEntriesOf(world)).map((entry) =>
      treeChannelEntrySchema.parse(entry),
    );
    const types = entries.map((entry) => entry.type);
    const folded = entries.reduce((tree, entry) => applyTreeEntry({ tree, entry }), emptyTree());
    const without = entries
      .filter((entry) => entry.type !== 'session_released')
      .reduce((tree, entry) => applyTreeEntry({ tree, entry }), emptyTree());

    expect(types.indexOf('session_released')).toBeGreaterThan(types.lastIndexOf('node_closed'));
    expect(folded).toEqual(without);
    expect(folded.nodes).toHaveLength(2);
  });

  it('records a main session’s release without a parent', async () => {
    const world = treeConversation();

    world.sessions.end({ id: world.main.id, state: 'completed' });
    world.sessions.release(world.main.id);

    const [released] = (await treeEntriesOf(world)).filter(
      (entry) => entry.type === 'session_released',
    );

    expect(released).toMatchObject({ sessionId: world.main.id });
    expect(released).not.toHaveProperty('parentSessionId');
  });

  it('records each session of a released subtree', async () => {
    const world = treeConversation();
    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: CALL,
      title: 'Child',
    });
    const grandchild = world.sessions.startChild({
      parentId: child.id,
      startedByCall: CALL,
      title: 'Grandchild',
    });

    world.sessions.end({ id: grandchild.id, state: 'completed' });
    world.sessions.end({ id: child.id, state: 'completed' });
    world.sessions.release(child.id);

    const released = (await treeEntriesOf(world))
      .filter((entry) => entry.type === 'session_released')
      .map((entry) => treeChannelEntrySchema.parse(entry))
      .map((entry) => ('sessionId' in entry ? entry.sessionId : undefined));

    expect(released.toSorted()).toEqual([child.id, grandchild.id].toSorted());
  });
});
