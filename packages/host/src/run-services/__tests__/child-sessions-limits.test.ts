import { describe, expect, it, vi } from 'vitest';
import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { ScopeLimitError } from '../../errors/scopes.errors.js';
import { startingWorld as worldOf } from '../../testing/starting-world.fake.js';
import { waitingWork } from '../../testing/waiting-work.fake.js';

const clock = useFixedClock();
const startingWorld = () => worldOf({ advance: clock.advance });

describe('a start at the conversation’s node limit', () => {
  it('closes the starter’s least recently active idle agent and starts, so the freed node is used at once', async () => {
    const world = await startingWorld();
    const first = world.start('first');
    const second = world.start('second');

    // The second started later but has been idle for longer.
    world.idleAfterStep(second.id);
    world.idleAfterStep(first.id);
    world.fillNodes();

    const fresh = world.start('fresh');

    expect(world.sessions.get(fresh.id)?.title).toBe('fresh');
    expect(world.sessions.isReleased(second.id)).toBe(true);
    expect(world.sessions.get(first.id)?.state).toBe('idle');
  });

  it('skips the one a never-forget rule protects and closes the next', async () => {
    const world = await startingWorld();
    const first = world.start('first');
    const second = world.start('second');

    world.idleAfterStep(first.id);
    world.idleAfterStep(second.id);
    world.sessions.send({ id: first.id, content: 'more', from: world.main });
    world.fillNodes();

    world.start('fresh');

    expect(world.sessions.get(first.id)?.state).toBe('idle');
    expect(world.sessions.isReleased(second.id)).toBe(true);
  });

  it('fails with the close-one-first message when none can be closed, and starts nothing', async () => {
    const world = await startingWorld();
    const running = world.start('running');

    world.fillNodes();

    const before = world.sessions.list().length;
    const refused = () => world.start('fresh');

    expect(refused).toThrow(ScopeLimitError);
    expect(refused).toThrow(/Close one first/);
    expect(world.sessions.list()).toHaveLength(before);
    expect(world.sessions.get(running.id)?.state).toBe('running');
  });

  it('tries once more and no more: a second refusal is thrown as the registry gave it', async () => {
    const world = await startingWorld();
    const idle = world.start('idle');
    const refusal = new NodeError({ reason: 'too_many_nodes', message: 'full' });
    const registryStart = vi.spyOn(world.sessions, 'startChild').mockImplementation(() => {
      throw refusal;
    });

    world.idleAfterStep(idle.id);

    expect(() => world.start('fresh')).toThrow(refusal);
    expect(registryStart).toHaveBeenCalledTimes(2);
    // The agent was closed for the retry that did not help.
    expect(world.sessions.isReleased(idle.id)).toBe(true);
  });

  it('does not retry a refusal that is not the node limit', async () => {
    const world = await startingWorld();
    const idle = world.start('idle');
    const other = new NodeError({ reason: 'duplicate_node', message: 'held' });
    const registryStart = vi.spyOn(world.sessions, 'startChild').mockImplementation(() => {
      throw other;
    });

    world.idleAfterStep(idle.id);

    expect(() => world.start('fresh')).toThrow(other);
    expect(registryStart).toHaveBeenCalledTimes(1);
    expect(world.sessions.get(idle.id)?.state).toBe('idle');
  });

  it('is for sub-agents only: a command at the limit keeps the registry’s error and closes nothing', async () => {
    const world = await startingWorld();
    const idle = world.start('idle');

    world.idleAfterStep(idle.id);
    world.fillNodes();

    const startCommand = () => world.tasks.start(waitingWork(world.main));

    expect(startCommand).toThrow(NodeError);
    expect(startCommand).toThrow(expect.objectContaining({ reason: 'too_many_nodes' }));
    expect(world.sessions.get(idle.id)?.state).toBe('idle');
  });
});

describe('a start at the scope’s child limit', () => {
  /** A scope full of idle agents of the main session, and one running agent `top` among them. */
  async function fullOfIdle() {
    const world = await startingWorld();

    return { world, ...world.fillScopeWithIdle() };
  }

  it('closes the least recently active idle agent of the starter', async () => {
    const { world, idle } = await fullOfIdle();
    const [oldest, next] = idle;

    world.start('fresh');

    expect(world.sessions.isReleased(oldest?.id ?? world.main)).toBe(true);
    expect(world.sessions.get(next?.id ?? world.main)?.state).toBe('idle');
  });

  it('closes only the starter’s own: another owner’s idle agents fill the scope and the start fails', async () => {
    const { world, top, idle } = await fullOfIdle();
    const refused = () => world.start('under top', top.id);

    expect(refused).toThrow(ScopeLimitError);
    expect(refused).toThrow(/Close one first/);
    expect(idle.some((agent) => world.sessions.isReleased(agent.id))).toBe(false);
  });
});
