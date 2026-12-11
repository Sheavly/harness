import { describe, expect, it, vi } from 'vitest';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { idleWorld } from '../../testing/idle-world.fake.js';
import { IdleLimits } from '../idle-limits.service.js';

const clock = useFixedClock();
const STEP_MS = 1000;
const CAP = 2;

/** The world and its limits, built as `runServices` builds them. */
function limitsOver(
  maxIdlePerOwner?: number,
  peersOf?: (id: SessionId) => Set<SessionId> | undefined,
) {
  const world = idleWorld();
  const limits = new IdleLimits({
    registry: world.registry,
    tasks: world.tasks,
    approvals: world.approvals,
    agents: world.agents,
    closed: world.closed,
    maxIdlePerOwner,
    peersOf,
  });

  return { world, limits };
}

/**
 * Sub-agents that start together, all running, then go idle in the order given (a step apart), so
 * the order of activity is the order of `idleOrder` and not the order they started in.
 */
function startedTogether(params: {
  world: ReturnType<typeof idleWorld>;
  count: number;
  idleOrder: number[];
  parent?: SessionId;
}): SessionId[] {
  const { world, count, idleOrder, parent } = params;
  const ids = Array.from({ length: count }, (_, index) =>
    world.runningAgent(parent, `agent-${String(index)}`),
  );

  for (const index of idleOrder) {
    clock.advance(STEP_MS);
    world.registry.idle({ id: ids[index] ?? world.main, outcome: 'completed' });
  }

  return ids;
}

const isReleased = (world: ReturnType<typeof idleWorld>, id: SessionId) =>
  world.registry.isReleased(id);

describe('IdleLimits: which idle sub-agent goes first', () => {
  it('closes the least recently active, not the first started', () => {
    const { world, limits } = limitsOver();
    const [first, second, third] = startedTogether({ world, count: 3, idleOrder: [1, 2, 0] });

    expect(limits.closeLeastRecent({ ownerId: world.main, reason: 'node_cap' })).toBe(true);
    // Started second, idle first: it was active least recently.
    expect(isReleased(world, second ?? world.main)).toBe(true);
    expect(world.registry.get(first ?? world.main)?.state).toBe('idle');
    expect(world.registry.get(third ?? world.main)?.state).toBe('idle');
  });

  it('keeps the order they started in for agents idle at the same moment', () => {
    const { world, limits } = limitsOver();
    const ids = Array.from({ length: 3 }, () => world.runningAgent());

    for (const id of ids) world.registry.idle({ id, outcome: 'completed' });

    limits.closeLeastRecent({ ownerId: world.main, reason: 'node_cap' });

    expect(isReleased(world, ids[0] ?? world.main)).toBe(true);
    expect(isReleased(world, ids[1] ?? world.main)).toBe(false);
  });

  it('skips one the never-forget rules protect and takes the next least recently active', () => {
    const { world, limits } = limitsOver();
    const [first, second, third] = startedTogether({ world, count: 3, idleOrder: [0, 1, 2] });

    // The least recently active still owes a report.
    world.startTaskOf(first ?? world.main);

    expect(limits.closeLeastRecent({ ownerId: world.main, reason: 'node_cap' })).toBe(true);
    expect(world.registry.get(first ?? world.main)?.state).toBe('idle');
    expect(isReleased(world, second ?? world.main)).toBe(true);
    expect(world.registry.get(third ?? world.main)?.state).toBe('idle');
  });

  it('closes nothing and says so when every idle one is protected or none is idle', () => {
    const { world, limits } = limitsOver();
    const [first] = startedTogether({ world, count: 2, idleOrder: [0] });

    world.queueMessageFor(first ?? world.main);

    // One idle with a message waiting, one still running.
    expect(limits.closeLeastRecent({ ownerId: world.main, reason: 'node_cap' })).toBe(false);
    expect(world.registry.get(first ?? world.main)?.state).toBe('idle');
  });

  it('closes only what the owner started: another owner’s idle agents stay', () => {
    const { world, limits } = limitsOver();
    const [top] = startedTogether({ world, count: 1, idleOrder: [] });
    const own = world.idleAgent(top, 'own');
    const foreign = world.idleAgent(world.main, 'foreign');

    expect(limits.closeLeastRecent({ ownerId: top ?? world.main, reason: 'node_cap' })).toBe(true);
    expect(isReleased(world, own)).toBe(true);
    expect(world.registry.get(foreign)?.state).toBe('idle');
  });

  it('records the reason it was given for the agent it closed', () => {
    const { world, limits } = limitsOver();
    const [first] = startedTogether({ world, count: 1, idleOrder: [0] });
    const node = world.nodeOf(first ?? world.main);

    limits.closeLeastRecent({ ownerId: world.main, reason: 'node_cap' });

    expect(world.closed.lookup(node)?.reason).toBe('node_cap');
  });
});

describe('IdleLimits: the per-owner cap', () => {
  it('closes down to the cap, least recently active first, as owner_cap', () => {
    const { world, limits } = limitsOver(CAP);
    const ids = startedTogether({ world, count: 4, idleOrder: [2, 0, 3, 1] });
    const closedNode = world.nodeOf(ids[2] ?? world.main);

    limits.keepWithinCap({ ownerId: world.main });

    // Idle 2 then 0 are the two least recently active; 3 and 1 stay.
    expect(ids.map((id) => isReleased(world, id))).toEqual([true, false, true, false]);
    expect(world.closed.lookup(closedNode)?.reason).toBe('owner_cap');
  });

  it('closes nothing at or under the cap', () => {
    const { world, limits } = limitsOver(CAP);
    const ids = startedTogether({ world, count: CAP, idleOrder: [0, 1] });

    limits.keepWithinCap({ ownerId: world.main });

    expect(ids.map((id) => isReleased(world, id))).toEqual([false, false]);
  });

  it('is off at 0 and with no cap', () => {
    for (const cap of [0, undefined]) {
      const { world, limits } = limitsOver(cap);
      const ids = startedTogether({ world, count: 5, idleOrder: [0, 1, 2, 3, 4] });

      limits.keepWithinCap({ ownerId: world.main });

      expect(ids.some((id) => isReleased(world, id))).toBe(false);
    }
  });

  it('takes the next one when the least recently active is protected, until the cap holds', () => {
    const { world, limits } = limitsOver(1);
    const [first, second, third] = startedTogether({ world, count: 3, idleOrder: [0, 1, 2] });

    world.startTaskOf(first ?? world.main);
    limits.keepWithinCap({ ownerId: world.main });

    // The protected one counts as idle but stays; the two after it are what makes it hold.
    expect(world.registry.get(first ?? world.main)?.state).toBe('idle');
    expect(isReleased(world, second ?? world.main)).toBe(true);
    expect(isReleased(world, third ?? world.main)).toBe(true);
  });

  it('stays over the cap and never throws while every one is protected', () => {
    const { world, limits } = limitsOver(1);
    const ids = startedTogether({ world, count: 3, idleOrder: [0, 1, 2] });

    for (const id of ids) world.queueMessageFor(id);

    expect(() => {
      limits.keepWithinCap({ ownerId: world.main });
    }).not.toThrow();
    expect(ids.some((id) => isReleased(world, id))).toBe(false);
  });

  it('keeps an owner within the cap when one of its sub-agents goes idle', async () => {
    const { world } = limitsOver(CAP);
    const ids = startedTogether({ world, count: CAP + 1, idleOrder: [0, 1] });

    clock.advance(STEP_MS);
    world.registry.idle({ id: ids[2] ?? world.main, outcome: 'completed' });

    // In a microtask, not inside the registry's announcement of the idle.
    expect(isReleased(world, ids[0] ?? world.main)).toBe(false);

    await Promise.resolve();

    expect(ids.map((id) => isReleased(world, id))).toEqual([true, false, false]);
  });

  it('with a cap of 1 keeps only the most recently active', () => {
    const { world, limits } = limitsOver(1);
    const ids = startedTogether({ world, count: 2, idleOrder: [1, 0] });

    limits.keepWithinCap({ ownerId: world.main });

    expect(ids.map((id) => isReleased(world, id))).toEqual([false, true]);
  });

  it('closes an agent with the idle ones under it in one close, and no more than the cap needs', () => {
    const { world, limits } = limitsOver(CAP);
    const { agent, child } = world.idleChain();

    clock.advance(STEP_MS);

    const others = [world.idleAgent(), world.idleAgent()];

    // The chain's top is the least recently active of the owner's three: its child goes with it
    // and does not count for the owner, so nothing else needs to go.
    limits.keepWithinCap({ ownerId: world.main });

    expect([agent, child].map((id) => isReleased(world, id))).toEqual([true, true]);
    expect(others.some((id) => isReleased(world, id))).toBe(false);
  });

  it('is not stopped by a registry that fails while it keeps the cap after an idle, and does it at the next check', async () => {
    const { world, limits } = limitsOver(1);
    const ids = startedTogether({ world, count: 3, idleOrder: [0, 1] });
    const closeAgent = vi.spyOn(world.registry, 'closeAgent').mockImplementation(() => {
      throw new SessionError({
        reason: 'unknown_session',
        sessionId: world.main,
        message: 'the session was gone',
      });
    });

    clock.advance(STEP_MS);
    world.registry.idle({ id: ids[2] ?? world.main, outcome: 'completed' });
    // An error thrown in the microtask would end the test run as an unhandled one.
    await Promise.resolve();

    expect(closeAgent).toHaveBeenCalled();
    expect(ids.some((id) => isReleased(world, id))).toBe(false);

    closeAgent.mockRestore();
    limits.keepWithinCap({ ownerId: world.main });

    // The next check, at whatever idle or start comes, works once the registry does.
    expect(ids.map((id) => isReleased(world, id))).toEqual([true, true, false]);
  });
});

describe('IdleLimits: among the agents a caller names', () => {
  it('closes the least recently active inside the set only', () => {
    const { world, limits } = limitsOver();
    const [first, second] = startedTogether({ world, count: 2, idleOrder: [0, 1] });
    const among = new Set([second ?? world.main]);

    expect(limits.closeLeastRecent({ ownerId: world.main, reason: 'node_cap', among })).toBe(true);
    expect(isReleased(world, first ?? world.main)).toBe(false);
    expect(isReleased(world, second ?? world.main)).toBe(true);
  });

  it('closes nothing when none inside the set can go, however many outside could', () => {
    const { world, limits } = limitsOver();

    startedTogether({ world, count: 2, idleOrder: [0, 1] });

    expect(
      limits.closeLeastRecent({ ownerId: world.main, reason: 'node_cap', among: new Set() }),
    ).toBe(false);
  });

  it('keeps the cap on those inside the set only: the others are not counted or closed', () => {
    const { world, limits } = limitsOver(1);
    const ids = startedTogether({ world, count: 4, idleOrder: [0, 1, 2, 3] });
    const among = new Set([ids[0] ?? world.main, ids[1] ?? world.main]);

    limits.keepWithinCap({ ownerId: world.main, among });

    expect(ids.map((id) => isReleased(world, id))).toEqual([true, false, false, false]);
  });

  it('keeps the cap of an owner per extension when an agent goes idle: only its peers count', async () => {
    const claimed: Set<SessionId>[] = [new Set(), new Set()];
    const { world } = limitsOver(1, (id) => claimed.find((peers) => peers.has(id)));
    const ids = startedTogether({ world, count: 3, idleOrder: [] });

    claimed[0]?.add(ids[0] ?? world.main).add(ids[1] ?? world.main);
    claimed[1]?.add(ids[2] ?? world.main);

    for (const index of [2, 0, 1]) {
      clock.advance(STEP_MS);
      world.registry.idle({ id: ids[index] ?? world.main, outcome: 'completed' });
    }

    await Promise.resolve();

    // The first extension holds two idle ones and keeps one; the second's one is not touched.
    expect(ids.map((id) => isReleased(world, id))).toEqual([true, false, false]);
  });

  it('counts all of an owner’s idle agents for one no extension has claimed', async () => {
    const { world } = limitsOver(1, () => undefined);
    const ids = startedTogether({ world, count: 3, idleOrder: [0, 1, 2] });

    await Promise.resolve();

    expect(ids.map((id) => isReleased(world, id))).toEqual([true, true, false]);
  });
});
