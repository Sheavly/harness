import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { reopenedWithWriters } from '../../testing/reopened-writers.fake.js';
import { treeConversation, treeEntriesOf } from '../../testing/tree-conversation.fake.js';

const CALL = callIdSchema.parse('call_1');
const clock = useFixedClock();

/** A conversation with one sub-agent: made now, idle after `RUN_MS`, and the moment it went idle. */
const RUN_MS = 1000;

function idledChild() {
  const world = treeConversation();
  const child = world.sessions.startChild({
    parentId: world.main.id,
    startedByCall: CALL,
    title: 'Reader',
  });

  clock.advance(RUN_MS);
  world.sessions.idle({ id: child.id, outcome: 'completed' });

  return { world, child, node: world.nodeOf(child.id), idleAt: clock.at };
}

type Idled = ReturnType<typeof idledChild>;

/** The tree entries about `node`, oldest first, as `{ type, state, at }`. */
async function lifeOf(params: { world: Idled['world']; node: string }) {
  const entries = await treeEntriesOf(params.world);

  return entries.flatMap((entry) => {
    const { node } = entry as unknown as { node?: { id: string; state: string } };

    return node?.id === params.node ? [{ type: entry.type, state: node.state, at: entry.at }] : [];
  });
}

describe('what the tree stores when an agent goes idle', () => {
  it('ends in a node_updated entry, stamped at the moment it went idle, and running again is a later one', async () => {
    const { world, child, node, idleAt } = idledChild();
    const idle = (await lifeOf({ world, node })).at(-1);

    expect(idle).toEqual({ type: 'node_updated', state: 'idle', at: idleAt });

    clock.advance(RUN_MS);
    world.sessions.resume(child.id);

    expect((await lifeOf({ world, node })).at(-1)).toEqual({
      type: 'node_updated',
      state: 'running',
      at: clock.at,
    });
  });

  it('writes an update for a status or model change while idle, and none for a message queued to it', async () => {
    const { world, child, node, idleAt } = idledChild();
    const before = await lifeOf({ world, node });

    clock.advance(RUN_MS);
    world.sessions.send({ id: child.id, content: 'more', from: world.main.id });
    expect(await lifeOf({ world, node })).toEqual(before);

    world.sessions.nodes.setStatus({ id: node, status: 'waiting' });

    const after = await lifeOf({ world, node });

    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1)).toEqual({ type: 'node_updated', state: 'idle', at: clock.at });
    expect(clock.at).not.toBe(idleAt);
  });
});

describe('since when a reopened agent has been idle', () => {
  it('is the moment it went idle, however often the conversation is reopened', async () => {
    const { world, child, idleAt } = idledChild();

    clock.advance(5 * RUN_MS);

    const first = await reopenedWithWriters(world);

    clock.advance(5 * RUN_MS);

    const second = await reopenedWithWriters(first);

    expect(first.sessions.restoredIdleSince(child.id)).toBe(idleAt);
    expect(second.sessions.restoredIdleSince(child.id)).toBe(idleAt);
  });

  it('is not moved by a status change made while idle', async () => {
    const { world, child, node, idleAt } = idledChild();

    clock.advance(RUN_MS);
    world.sessions.nodes.setStatus({ id: node, status: 'waiting' });
    clock.advance(RUN_MS);

    const back = await reopenedWithWriters(world);

    expect(back.sessions.restoredIdleSince(child.id)).toBe(idleAt);
  });

  it('is the moment of the latest idling when the agent ran again in between', async () => {
    const { world, child } = idledChild();

    clock.advance(RUN_MS);
    world.sessions.resume(child.id);
    clock.advance(RUN_MS);
    world.sessions.idle({ id: child.id, outcome: 'completed' });

    const idleAgain = clock.at;

    clock.advance(RUN_MS);

    const back = await reopenedWithWriters(world);

    expect(back.sessions.restoredIdleSince(child.id)).toBe(idleAgain);
  });

  it('is none for an agent that was running when the process stopped; the next reopen reads the time its reopen idled it', async () => {
    const world = treeConversation();
    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: CALL,
      title: 'Reader',
    });

    clock.advance(RUN_MS);

    const first = await reopenedWithWriters(world);
    const reopenedAt = clock.at;

    expect(first.sessions.restoredIdleSince(child.id)).toBeUndefined();

    await first.tree.flush();
    clock.advance(RUN_MS);

    const second = await reopenedWithWriters(first);

    expect(second.sessions.restoredIdleSince(child.id)).toBe(reopenedAt);
  });

  it('is none for a session that was not revived, and for an unknown one', async () => {
    const { world } = idledChild();
    const ended = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: callIdSchema.parse('call_2'),
      title: 'Ended',
    });

    world.sessions.end({ id: ended.id, state: 'completed' });

    const back = await reopenedWithWriters(world);

    expect(back.sessions.restoredIdleSince(ended.id)).toBeUndefined();
    expect(back.sessions.restoredIdleSince(world.main.id)).toBeUndefined();
    expect(back.sessions.restoredIdleSince(sessionIdSchema.parse('nobody'))).toBeUndefined();
  });
});
