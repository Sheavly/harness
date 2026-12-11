import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { reopenedWithWriters } from '@sheavly/runtime/testing/reopened-writers.fake';
import { treeConversation } from '@sheavly/runtime/testing/tree-conversation.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { ChildRunningError } from '../../errors/scopes.errors.js';
import { idleWorld } from '../../testing/idle-world.fake.js';
import { runOf, scopeOver } from '../../testing/scope-over.fake.js';

const clock = useFixedClock();
const STEP_MS = 1000;

/** Lets a step pass, then idles `agent`, so the time it went idle is the clock's now. */
function idledAfterStep(world: ReturnType<typeof idleWorld>, agent: SessionId) {
  clock.advance(STEP_MS);
  world.registry.idle({ id: agent, outcome: 'completed' });
}

describe('the idle-since clock', () => {
  it('is set at the moment a sub-agent goes idle', () => {
    const world = idleWorld();
    const agent = world.runningAgent();

    expect(world.agents.idleSince(agent)).toBeUndefined();

    idledAfterStep(world, agent);

    expect(world.agents.idleSince(agent)).toBe(clock.at);
  });

  it('is dropped by a resume, and the next idle sets the new time', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.registry.resume(agent);

    expect(world.agents.idleSince(agent)).toBeUndefined();

    idledAfterStep(world, agent);

    expect(world.agents.idleSince(agent)).toBe(clock.at);
  });

  it('is dropped when the sub-agent ends, and when it is released', () => {
    const world = idleWorld();
    const ended = world.idleAgent();
    const released = world.idleAgent();

    world.registry.end({ id: ended, state: 'completed' });
    expect(world.agents.idleSince(ended)).toBeUndefined();

    world.registry.end({ id: released, state: 'completed' });
    world.registry.release(released);
    expect(world.agents.idleSince(released)).toBeUndefined();
  });

  it('is not kept for the main session', () => {
    const world = idleWorld();

    world.registry.idle({ id: world.main, outcome: 'completed' });

    expect(world.agents.idleSince(world.main)).toBeUndefined();
  });

  it('seeds a sub-agent already idle at construction from now', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    clock.advance(STEP_MS);

    const later = idleWorld({ registry: world.registry, main: world.main });

    expect(world.agents.idleSince(agent)).toBe(clock.at - STEP_MS);
    expect(later.agents.idleSince(agent)).toBe(clock.at);
  });

  it('seeds a revived agent from the time the stored conversation says it went idle', async () => {
    const stopped = treeConversation();
    const child = stopped.sessions.startChild({
      parentId: stopped.main.id,
      startedByCall: callIdSchema.parse('call_1'),
      title: 'Reader',
    });

    clock.advance(STEP_MS);
    stopped.sessions.idle({ id: child.id, outcome: 'completed' });

    const idledAt = clock.at;

    clock.advance(10 * STEP_MS);

    const back = await reopenedWithWriters(stopped);
    const world = idleWorld({ registry: back.sessions, tasks: back.tasks, main: back.main.id });

    expect(world.agents.idleSince(child.id)).toBe(idledAt);
    expect(world.agents.idleSince(child.id)).not.toBe(clock.at);
  });
});

describe('the running set the child-sessions scope shares', () => {
  it('shows a run in flight as running and refuses a second one', async () => {
    const world = idleWorld();
    const { scope, release } = scopeOver(world);
    const child = scope.startChild({
      parentId: world.main,
      startedByCall: callIdSchema.parse('c1'),
      title: 'child',
    });
    const first = scope.runChild(runOf(child));

    expect(world.agents.isRunning(child.id)).toBe(true);
    await expect(scope.runChild(runOf(child))).rejects.toThrow(ChildRunningError);

    release();
    await first;

    expect(world.agents.isRunning(child.id)).toBe(false);
  });
});
