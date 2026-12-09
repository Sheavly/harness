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

  it('settles a sub-agent that was still open as interrupted, at the time of the reopen', async () => {
    const { world, child } = ranConversation({ childEnds: false });
    const before = clock.at;

    clock.advance(60_000);

    const sessions = await reopenedFromChannels(world);

    expect(sessions.get(child.id)).toMatchObject({
      state: 'interrupted',
      lastOutcome: 'interrupted',
      endedAt: before + 60_000,
    });
  });

  it('settles a sub-agent that was idle, open for another run, as that run ended, not as cut off', async () => {
    const { world, child } = ranConversation({ childEnds: false });

    // The sub-agent finished a run and stayed open: idle, with how the run ended.
    world.sessions.idle({ id: child.id, outcome: 'completed' });

    const sessions = await reopenedFromChannels(world);

    expect(sessions.get(child.id)).toMatchObject({ state: 'completed', lastOutcome: 'completed' });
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
  });
});
