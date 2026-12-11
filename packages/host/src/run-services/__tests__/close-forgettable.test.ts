import { describe, expect, it, vi } from 'vitest';
import { idleWorld } from '../../testing/idle-world.fake.js';

describe('closing a forgettable sub-agent', () => {
  it('closes an idle subtree and lists each agent with its title, owner and reason', () => {
    const world = idleWorld();
    const { agent, child } = world.idleChain(['Reader', 'Helper']);
    const [agentNode, childNode] = [agent, child].map(world.nodeOf);
    const outcome = world.close(agent, 'idle_time');

    expect(outcome).toEqual({
      closed: [
        { id: agent, nodeId: agentNode, title: 'Reader', ownerId: world.main, reason: 'idle_time' },
        { id: child, nodeId: childNode, title: 'Helper', ownerId: agent, reason: 'idle_time' },
      ],
    });
    // Released: gone from the registry, so a start's re-check of `idle` finds nothing to run on.
    expect(world.registry.get(agent)).toBeUndefined();
    expect(world.registry.get(child)).toBeUndefined();
    expect(world.registry.isReleased(agent)).toBe(true);
    expect(world.agents.idleSince(agent)).toBeUndefined();
    expect(world.registry.get(world.main)).toBeDefined();
  });

  it('closes nothing when a descendant is running', () => {
    const world = idleWorld();
    const agent = world.runningAgent();
    const running = world.runningAgent(agent);

    world.registry.idle({ id: agent, outcome: 'completed' });

    const before = world.registry.list().map((session) => ({ ...session }));

    expect(world.close(agent)).toEqual({ refused: 'not_idle' });
    expect(world.registry.list()).toEqual(before);
    expect(world.registry.get(running)?.state).toBe('running');
    expect(world.registry.isReleased(agent)).toBe(false);
  });

  it('closes nothing when a task of the agent is started, naming the report', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.startTaskOf(agent);

    expect(world.close(agent)).toEqual({ refused: 'report_pending' });
    expect(world.registry.get(agent)?.state).toBe('idle');
  });

  it('refuses a session that is not a sub-agent', () => {
    const world = idleWorld();

    expect(world.close(world.main)).toEqual({ refused: 'unknown' });
    expect(world.registry.get(world.main)?.state).toBe('running');
  });
});

describe('who may close a sub-agent', () => {
  it('refuses a caller that did not start the agent and closes nothing', () => {
    const world = idleWorld();
    const agent = world.idleAgent();
    const other = world.idleAgent();
    const before = world.registry.list().map((session) => ({ ...session }));

    expect(world.close(agent, 'owner_cap', other)).toEqual({ refused: 'not_owner' });
    expect(world.registry.list()).toEqual(before);
  });

  it('refuses the agent itself as its owner, and an ancestor that is not its parent', () => {
    const world = idleWorld();
    const { agent, child } = world.idleChain();

    expect(world.close(child, 'owner_cap', child)).toEqual({ refused: 'not_owner' });
    expect(world.close(child, 'owner_cap', world.main)).toEqual({ refused: 'not_owner' });
    expect(world.registry.get(child)).toBeDefined();
    expect(world.registry.get(agent)).toBeDefined();
  });

  it('closes an agent for the session that started it, reporting that owner', () => {
    const world = idleWorld();
    const { agent, child } = world.idleChain();

    const childNode = world.nodeOf(child);

    expect(world.close(child, 'owner_cap', agent)).toEqual({
      closed: [
        { id: child, nodeId: childNode, title: 'Child', ownerId: agent, reason: 'owner_cap' },
      ],
    });
    expect(world.registry.get(child)).toBeUndefined();
  });

  it('keeps an id that does not exist as unknown, whoever asks', () => {
    const world = idleWorld();
    const gone = world.idleAgent();

    world.close(gone);

    expect(world.close(gone, 'owner_cap', world.main)).toEqual({ refused: 'unknown' });
  });
});

describe('when the registry declines after the check passed', () => {
  it('reports the refusal as running and lists nothing as closed', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    vi.spyOn(world.registry, 'closeAgent').mockReturnValue(false);

    expect(world.close(agent)).toEqual({ refused: 'running' });
  });
});

describe('what the host keeps for a closed agent', () => {
  it('holds no idle time and no running mark for any closed id', () => {
    const world = idleWorld();
    const { agent, child } = world.idleChain();

    world.agents.markRunning(agent);
    world.agents.unmarkRunning(agent);

    expect(world.agents.idleSince(agent)).toBeDefined();
    expect(world.agents.idleSince(child)).toBeDefined();

    world.close(agent);

    for (const id of [agent, child]) {
      expect(world.agents.idleSince(id)).toBeUndefined();
      expect(world.agents.isRunning(id)).toBe(false);
    }
  });
});

describe('the two halves of the race between a close and a new run', () => {
  it('after a close the agent is released, so nothing finds it idle to start on', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    world.close(agent);

    expect(world.registry.get(agent)).toBeUndefined();
  });

  it('once a task is listed for the agent a close refuses, however late the start', () => {
    const world = idleWorld();
    const agent = world.idleAgent();

    expect(world.check(agent)).toEqual({ ok: true });

    world.startTaskOf(agent);

    expect(world.close(agent)).toEqual({ refused: 'report_pending' });
    expect(world.registry.isReleased(agent)).toBe(false);
  });
});
