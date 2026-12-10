import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { loopBody, loopEventsOf } from '../../testing/loop-events.fake.js';
import { reopenedFromChannels } from '../../testing/reopened-conversation.fake.js';
import { STARTED_BY } from '../../testing/sessions.fake.js';
import { treeConversation } from '../../testing/tree-conversation.fake.js';

/** A conversation that ran, left behind in its channels: a main session with one sub-agent. */
function ranConversation(params: { childEnds: boolean }) {
  const world = treeConversation();
  const { sessions, main } = world;
  const child = sessions.startChild({
    parentId: main.id,
    startedByCall: STARTED_BY,
    title: 'Reader',
  });

  loopEventsOf({ world })(loopBody.text('main says'));
  loopEventsOf({ world, session: child.id })(loopBody.text('child says'));
  if (params.childEnds) sessions.end({ id: child.id, state: 'completed' });
  sessions.idle({ id: main.id, outcome: 'completed' });

  return { world, main, child };
}

describe('carrying on a stored conversation, read from its channels', () => {
  const clock = useFixedClock();

  it('restores the main session idle for its next prompt, with its title', async () => {
    const { world, main } = ranConversation({ childEnds: true });
    const sessions = await reopenedFromChannels(world);

    expect(sessions.restoredMain()).toMatchObject({ id: main.id, depth: 1 });
    expect(sessions.get(main.id)).toMatchObject({ state: 'idle', title: 'Main' });
    expect(() => sessions.resume(main.id)).not.toThrow();
  });

  it('brings back a sub-agent that was still running idle, with the outcome interrupted, under the node it had', async () => {
    const { world, child } = ranConversation({ childEnds: false });
    const sessions = await reopenedFromChannels(world);

    expect(sessions.get(child.id)).toMatchObject({ state: 'idle', lastOutcome: 'interrupted' });
    expect(sessions.get(child.id)?.endedAt).toBeUndefined();
    expect(sessions.nodeIdOf(child.id)).toBe(world.nodeOf(child.id));
    expect(sessions.nodes.get(world.nodeOf(child.id))).toMatchObject({
      state: 'idle',
      lastOutcome: 'interrupted',
    });
  });

  it('brings back a sub-agent that was idle, open for another run, idle with how that run ended', async () => {
    const { world, child } = ranConversation({ childEnds: false });

    // The sub-agent finished a run and stayed open: idle, with how the run ended.
    world.sessions.idle({ id: child.id, outcome: 'completed' });

    const sessions = await reopenedFromChannels(world);

    expect(sessions.get(child.id)).toMatchObject({ state: 'idle', lastOutcome: 'completed' });
    expect(sessions.nodeIdOf(child.id)).toBe(world.nodeOf(child.id));
  });

  it('keeps the main agent’s node: the id a conversation had is the id it goes on with', async () => {
    const { world, main } = ranConversation({ childEnds: true });
    const sessions = await reopenedFromChannels(world);

    expect(sessions.nodeIdOf(main.id)).toBe(world.nodeOf(main.id));
    expect(sessions.restoredMain()).toMatchObject({ id: main.id });
  });

  it('hands the sub-agents that go on to the first that asks, parents first, and to no one else', async () => {
    const { world, child } = ranConversation({ childEnds: false });
    const sessions = await reopenedFromChannels(world);

    expect(sessions.takeRestoredAgents().map(({ id }) => id)).toEqual([child.id]);
    expect(sessions.takeRestoredAgents()).toEqual([]);
  });

  it('closes a sub-agent whose parent node did not go on, as the run it finished ended: the conversation was closed before a reopen kept its nodes', async () => {
    const { world, main, child } = ranConversation({ childEnds: false });

    world.sessions.idle({ id: child.id, outcome: 'completed' });
    // The main session ended with the conversation: its node ended, and the reopen gives it a new one.
    world.sessions.end({ id: main.id, state: 'completed' });

    const sessions = await reopenedFromChannels(world);

    expect(sessions.get(child.id)).toMatchObject({ state: 'completed', lastOutcome: 'completed' });
    expect(sessions.nodeIdOf(main.id)).not.toBe(world.nodeOf(main.id));
    expect(sessions.takeRestoredAgents()).toEqual([]);
  });

  it('closes a sub-agent that was running, as lost, when its parent node did not go on', async () => {
    const { world, main, child } = ranConversation({ childEnds: false });
    const before = clock.at;

    world.sessions.end({ id: main.id, state: 'completed' });
    clock.advance(60_000);

    const sessions = await reopenedFromChannels(world);

    expect(sessions.get(child.id)).toMatchObject({
      state: 'interrupted',
      lastOutcome: 'interrupted',
      endedAt: before + 60_000,
    });
  });

  it('leaves a sub-agent that finished as it finished', async () => {
    const { world, child } = ranConversation({ childEnds: true });
    const sessions = await reopenedFromChannels(world);

    expect(sessions.get(child.id)).toMatchObject({ state: 'completed' });
  });

  it('brings back a conversation that was closed, idle and ready for a prompt', async () => {
    const world = treeConversation();

    world.sessions.end({ id: world.main.id, state: 'completed' });

    const back = await reopenedFromChannels(world);

    expect(back.get(world.main.id)).toMatchObject({ state: 'idle', lastOutcome: 'completed' });
    expect(back.get(world.main.id)?.endedAt).toBeUndefined();
    // Its node ended with it, and an ended node is not reopened: the main agent has a node of its own.
    expect(back.nodeIdOf(world.main.id)).not.toBe(world.nodeOf(world.main.id));
  });
});
