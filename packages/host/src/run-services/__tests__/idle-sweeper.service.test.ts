import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { idleWorld } from '../../testing/idle-world.fake.js';
import { restoredRegistry } from '../../testing/restored-idle.fake.js';
import { IdleLimits } from '../idle-limits.service.js';
import { IdleSweeper, sweepIntervalOf } from '../idle-sweeper.service.js';

const clock = useFixedClock();
const STEP_MS = 1000;
const TIMEOUT_MS = 10_000;
// A quarter of the time, within the sweeper's bounds.
const INTERVAL_MS = 2500;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Lets `ms` pass, a second at a time, for the clock and for the timers. */
function pass(ms: number): void {
  for (let spent = 0; spent < ms; spent += STEP_MS) {
    clock.advance(STEP_MS);
    vi.advanceTimersByTime(STEP_MS);
  }
}

/** A sweeper over `world`, as `runServices` builds one: with its own `IdleLimits`. */
function sweepOver(params: {
  world: ReturnType<typeof idleWorld>;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
  onSweepError?: ((error: unknown) => void) | undefined;
}) {
  const { world, timeoutMs, signal, onSweepError } = params;
  const limits = new IdleLimits({
    registry: world.registry,
    tasks: world.tasks,
    approvals: world.approvals,
    agents: world.agents,
    closed: world.closed,
  });

  return IdleSweeper.start({ limits, timeoutMs, signal, onSweepError });
}

/** A new world and a sweeper over it with the time `TIMEOUT_MS`, unless another is given. */
function sweptWorld(params: { timeoutMs?: number; signal?: AbortSignal } = {}) {
  const world = idleWorld();
  const sweeper = sweepOver({ world, timeoutMs: TIMEOUT_MS, ...params });

  return { world, sweeper };
}

const isReleased = (world: ReturnType<typeof idleWorld>, id: SessionId) =>
  world.registry.isReleased(id);

describe('the sweeper: which idle sub-agents it closes', () => {
  it('closes the ones idle past the time and spares the ones not, recording idle_time for the owner', () => {
    const { world } = sweptWorld();
    const old = world.idleAgent();
    const oldNode = world.nodeOf(old);

    pass(6 * STEP_MS);

    const recent = world.idleAgent();

    pass(5 * STEP_MS);

    expect(isReleased(world, old)).toBe(true);
    expect(isReleased(world, recent)).toBe(false);
    expect(world.closed.lookup(oldNode)).toMatchObject({
      reason: 'idle_time',
      ownerIds: [world.main],
    });
  });

  it('closes one idle for exactly the time and not one a millisecond short of it', () => {
    const { world } = sweptWorld();
    const agent = world.idleAgent();

    clock.advance(TIMEOUT_MS - 1);
    vi.advanceTimersByTime(TIMEOUT_MS);

    expect(isReleased(world, agent)).toBe(false);

    clock.advance(1);
    vi.advanceTimersByTime(INTERVAL_MS);

    expect(isReleased(world, agent)).toBe(true);
  });

  it('is per owner: an old idle agent under an owner that is itself recently active goes', () => {
    const { world } = sweptWorld();
    const top = world.runningAgent();
    const below = world.idleAgent(top, 'below');
    const beside = world.idleAgent();

    pass(TIMEOUT_MS + INTERVAL_MS);

    expect(isReleased(world, beside)).toBe(true);
    expect(isReleased(world, below)).toBe(true);
    // The owner is running, not idle for any time: it stays.
    expect(world.registry.get(top)?.state).toBe('running');
  });

  /** A swept world with an idle agent that has an idle child, both idle since now. */
  function idleParentWithKid() {
    const { world } = sweptWorld();
    const top = world.runningAgent();
    const kid = world.idleAgent(top, 'kid');

    world.registry.idle({ id: top, outcome: 'completed' });

    return { world, top, kid };
  }

  it('closes a parent past the time only when everything under it is past it too', () => {
    const { world, top, kid } = idleParentWithKid();

    pass(8 * STEP_MS);
    // The kid is used again and idles later than its parent has.
    world.registry.resume(kid);
    world.registry.idle({ id: kid, outcome: 'completed' });
    pass(4 * STEP_MS);

    // The parent has been idle for twelve seconds, the kid for four: nothing goes.
    expect(isReleased(world, top)).toBe(false);
    expect(isReleased(world, kid)).toBe(false);

    pass(8 * STEP_MS);

    expect(isReleased(world, top)).toBe(true);
    expect(isReleased(world, kid)).toBe(true);
  });

  it('counts a subtree as past the time when its newest member is exactly that old', () => {
    const { world, top, kid } = idleParentWithKid();

    clock.advance(TIMEOUT_MS - 1);
    vi.advanceTimersByTime(TIMEOUT_MS);

    expect(isReleased(world, top)).toBe(false);

    clock.advance(1);
    vi.advanceTimersByTime(INTERVAL_MS);

    expect(isReleased(world, top)).toBe(true);
    expect(isReleased(world, kid)).toBe(true);
  });

  it('closes everything past the time in one look after a long jump of the clock, as after a sleep', () => {
    const { world } = sweptWorld();
    const top = world.runningAgent();
    const under = [world.idleAgent(top, 'a'), world.idleAgent(top, 'b')];
    const beside = [world.idleAgent(), world.idleAgent()];

    clock.advance(86_400_000);
    vi.advanceTimersByTime(INTERVAL_MS);

    expect([...under, ...beside].map((agent) => isReleased(world, agent))).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it('closes every one of an owner past the time in a single look', () => {
    const { world } = sweptWorld();
    const agents = [world.idleAgent(), world.idleAgent(), world.idleAgent()];

    clock.advance(2 * TIMEOUT_MS);
    vi.advanceTimersByTime(INTERVAL_MS);

    expect(agents.map((agent) => isReleased(world, agent))).toEqual([true, true, true]);
  });

  it('does not close one a message woke or a run used in time: its idle time starts again', () => {
    const { world } = sweptWorld();
    const agent = world.idleAgent();

    pass(6 * STEP_MS);
    world.registry.resume(agent);
    world.registry.idle({ id: agent, outcome: 'completed' });
    pass(6 * STEP_MS);

    expect(isReleased(world, agent)).toBe(false);

    // The next look after the second idle has been ten seconds old comes at most a look later.
    pass(4 * STEP_MS + INTERVAL_MS);

    expect(isReleased(world, agent)).toBe(true);
  });

  it('skips one the never-forget rules protect and closes it at a later tick once nothing does', () => {
    const { world } = sweptWorld();
    const waiting = world.idleAgent();
    const free = world.idleAgent();

    world.queueMessageFor(waiting);
    pass(TIMEOUT_MS + INTERVAL_MS);

    expect(isReleased(world, free)).toBe(true);
    expect(isReleased(world, waiting)).toBe(false);

    world.registry.takeMessages(waiting);
    vi.advanceTimersByTime(INTERVAL_MS);

    expect(isReleased(world, waiting)).toBe(true);
  });

  it('is off with no time or 0, and then holds no timer', () => {
    for (const timeoutMs of [0, undefined]) {
      const world = idleWorld();
      const agent = world.idleAgent();

      sweepOver({ world, timeoutMs });

      expect(vi.getTimerCount()).toBe(0);
      pass(10 * TIMEOUT_MS);

      expect(isReleased(world, agent)).toBe(false);
    }
  });
});

describe('the sweeper: its timer', () => {
  it('does not keep the process alive', () => {
    const made = vi.spyOn(globalThis, 'setTimeout');

    sweptWorld();

    expect(made).toHaveBeenCalledTimes(1);
    const timer: unknown = made.mock.results[0]?.value;

    expect(timer instanceof Object && 'hasRef' in timer && typeof timer.hasRef === 'function').toBe(
      true,
    );
    expect((timer as ReturnType<typeof setTimeout>).hasRef()).toBe(false);
  });

  it('is cleared by stop, and nothing is swept after it', () => {
    const { world, sweeper } = sweptWorld();
    const agent = world.idleAgent();

    expect(vi.getTimerCount()).toBe(1);

    sweeper.stop();
    sweeper.stop();

    expect(vi.getTimerCount()).toBe(0);
    pass(10 * TIMEOUT_MS);

    expect(isReleased(world, agent)).toBe(false);
  });

  it('is cleared when the signal aborts, and a signal already aborted starts none', () => {
    const lifetime = new AbortController();
    const { world } = sweptWorld({ signal: lifetime.signal });
    const agent = world.idleAgent();

    expect(vi.getTimerCount()).toBe(1);

    lifetime.abort();

    expect(vi.getTimerCount()).toBe(0);
    pass(10 * TIMEOUT_MS);

    expect(isReleased(world, agent)).toBe(false);

    const aborted = new AbortController();

    aborted.abort();
    sweptWorld({ signal: aborted.signal });
    pass(STEP_MS);

    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps going when the registry refuses a sweep', () => {
    const { world } = sweptWorld();
    const agent = world.idleAgent();
    const refusing = vi.spyOn(world.registry, 'list').mockImplementationOnce(() => {
      throw new SessionError({
        reason: 'unknown_session',
        sessionId: world.main,
        message: 'the session was gone',
      });
    });

    pass(TIMEOUT_MS + INTERVAL_MS);

    expect(refusing).toHaveBeenCalled();
    expect(isReleased(world, agent)).toBe(true);
  });

  it('drops any error of a tick, tells it, keeps the timer and sweeps again at the next', () => {
    const told: unknown[] = [];
    const world = idleWorld();
    const agent = world.idleAgent();
    const failure = new Error('not a refusal of the registry');

    sweepOver({ world, timeoutMs: TIMEOUT_MS, onSweepError: (error) => told.push(error) });
    vi.spyOn(world.registry, 'list').mockImplementationOnce(() => {
      throw failure;
    });
    clock.advance(TIMEOUT_MS);

    expect(() => vi.advanceTimersByTime(INTERVAL_MS)).not.toThrow();
    expect(told).toEqual([failure]);
    expect(vi.getTimerCount()).toBe(1);
    expect(isReleased(world, agent)).toBe(false);

    vi.advanceTimersByTime(INTERVAL_MS);

    expect(isReleased(world, agent)).toBe(true);
  });

  it('drops an error of the first sweep too: it does not stop the start and the sweeper goes on', () => {
    const told: unknown[] = [];
    const world = idleWorld();
    const agent = world.idleAgent();
    const failure = new Error('a bad restored state');

    vi.spyOn(world.registry, 'list').mockImplementationOnce(() => {
      throw failure;
    });

    expect(() =>
      sweepOver({ world, timeoutMs: TIMEOUT_MS, onSweepError: (error) => told.push(error) }),
    ).not.toThrow();
    expect(told).toEqual([failure]);
    expect(vi.getTimerCount()).toBe(1);

    clock.advance(TIMEOUT_MS);
    vi.advanceTimersByTime(INTERVAL_MS);

    expect(isReleased(world, agent)).toBe(true);
  });

  it('drops an error unheard when nobody listens', () => {
    const world = idleWorld();

    vi.spyOn(world.registry, 'list').mockImplementationOnce(() => {
      throw new Error('boom');
    });

    expect(() => sweepOver({ world, timeoutMs: TIMEOUT_MS })).not.toThrow();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('takes its listener off the signal when it stops', () => {
    const lifetime = new AbortController();
    const removed = vi.spyOn(lifetime.signal, 'removeEventListener');
    const { sweeper } = sweptWorld({ signal: lifetime.signal });

    sweeper.stop();

    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function));
  });
});

describe('the sweeper: how often it looks', () => {
  it('is a quarter of the time, never under a second and never over a minute', () => {
    expect(sweepIntervalOf(1)).toBe(1000);
    expect(sweepIntervalOf(3999)).toBe(1000);
    expect(sweepIntervalOf(TIMEOUT_MS)).toBe(INTERVAL_MS);
    expect(sweepIntervalOf(200_000)).toBe(50_000);
    expect(sweepIntervalOf(86_400_000)).toBe(60_000);
  });

  it('waits that long between two looks', () => {
    const { world } = sweptWorld({ timeoutMs: 1 });
    const agent = world.idleAgent();

    clock.advance(10);
    vi.advanceTimersByTime(999);

    expect(isReleased(world, agent)).toBe(false);

    vi.advanceTimersByTime(1);

    expect(isReleased(world, agent)).toBe(true);
  });
});

describe('the sweeper: a reopened conversation', () => {
  it('closes the restored agents idle past the time when it starts, with no tick', () => {
    const { registry, main, child } = restoredRegistry({
      startedAt: clock.at - 100 * TIMEOUT_MS,
      idleSince: clock.at - 50 * TIMEOUT_MS,
    });
    const world = idleWorld({ registry, main });
    const node = world.nodeOf(child);

    sweepOver({ world, timeoutMs: TIMEOUT_MS });

    expect(registry.isReleased(child)).toBe(true);
    expect(world.closed.lookup(node)).toMatchObject({ reason: 'idle_time', ownerIds: [main] });
  });

  it('leaves a restored agent idle for less than the time, and one with no stored time counts from the reopen', () => {
    const recent = restoredRegistry({
      startedAt: clock.at - 100 * TIMEOUT_MS,
      idleSince: clock.at - TIMEOUT_MS + STEP_MS,
    });
    const unstored = restoredRegistry({ startedAt: clock.at - 100 * TIMEOUT_MS });

    for (const { registry, main, child } of [recent, unstored]) {
      sweepOver({ world: idleWorld({ registry, main }), timeoutMs: TIMEOUT_MS });

      expect(registry.isReleased(child)).toBe(false);
    }
  });
});
