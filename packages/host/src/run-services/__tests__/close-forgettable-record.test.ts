import { describe, expect, it, vi } from 'vitest';
import { idleWorld } from '../../testing/idle-world.fake.js';

/** main > outer > middle, both idle: closing `outer` takes `middle` with it. */
function nestedWorld() {
  const world = idleWorld();
  const outer = world.runningAgent();
  const middle = world.runningAgent(outer);
  const nodes = { outer: world.nodeOf(outer), middle: world.nodeOf(middle) };

  for (const id of [middle, outer]) world.registry.idle({ id, outcome: 'completed' });

  return { world, outer, middle, nodes };
}

describe('what a close records for the closed agents', () => {
  it('records each closed node, descendants too, with the reason and the owner’s lineage', () => {
    const { world, outer, nodes } = nestedWorld();

    world.close(outer, 'node_cap', world.main);

    for (const nodeId of [nodes.outer, nodes.middle]) {
      expect(world.closed.lookup(nodeId)).toEqual({ reason: 'node_cap', ownerIds: [world.main] });
    }
  });

  it('lets the owner and an ancestor read the reason, and another branch nothing', () => {
    const { world, outer, middle, nodes } = nestedWorld();
    const beside = world.idleAgent();
    const ask = (sessionId: typeof outer) =>
      world.reader.closedReason({ sessionId, id: nodes.middle });

    world.close(middle, 'idle_time', outer);

    expect(ask(outer)).toBe('idle_time');
    expect(ask(world.main)).toBe('idle_time');
    expect(ask(beside)).toBeUndefined();
    expect(ask(middle)).toBeUndefined();
  });

  it('is a new record for each world built over a registry: it starts empty', () => {
    const { world, outer, middle, nodes } = nestedWorld();

    world.close(middle, 'idle_time', outer);

    const { registry, tasks, main } = world;
    const reopened = idleWorld({ registry, tasks, main });

    expect(reopened.reader.closedReason({ sessionId: outer, id: nodes.middle })).toBeUndefined();
  });

  it('records nothing for a caller that is not the owner', () => {
    const { world, middle, nodes } = nestedWorld();

    expect(world.close(middle, 'idle_time', world.main)).toEqual({ refused: 'not_owner' });
    expect(world.closed.lookup(nodes.middle)).toBeUndefined();
  });

  it('records nothing for an agent with a task whose report is owed', () => {
    const { world, outer, middle, nodes } = nestedWorld();

    world.startTaskOf(middle);

    expect(world.close(middle, 'idle_time', outer)).toEqual({ refused: 'report_pending' });
    expect(world.closed.lookup(nodes.middle)).toBeUndefined();
  });

  it('records nothing for a session that is not a sub-agent', () => {
    const world = idleWorld();

    expect(world.close(world.main)).toEqual({ refused: 'unknown' });
    expect(world.closed.lookup(world.nodeOf(world.main))).toBeUndefined();
  });

  it('records nothing for an agent that is not idle', () => {
    const world = idleWorld();
    const agent = world.runningAgent();
    const node = world.nodeOf(agent);

    expect(world.close(agent)).toEqual({ refused: 'not_idle' });
    expect(world.closed.lookup(node)).toBeUndefined();
  });

  it('records nothing when the registry declines after the check passed', () => {
    const world = idleWorld();
    const agent = world.idleAgent();
    const node = world.nodeOf(agent);

    vi.spyOn(world.registry, 'closeAgent').mockReturnValue(false);

    expect(world.close(agent)).toEqual({ refused: 'running' });
    expect(world.closed.lookup(node)).toBeUndefined();
  });
});
