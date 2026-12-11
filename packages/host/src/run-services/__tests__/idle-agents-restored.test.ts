import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { idleWorld } from '../../testing/idle-world.fake.js';
import { restoredRegistry } from '../../testing/restored-idle.fake.js';
import { runOf, scopeOver } from '../../testing/scope-over.fake.js';

const clock = useFixedClock();
const STEP_MS = 1000;
const FAR_MS = 1_000_000;

/** A reopened registry whose agent started `10 * STEP_MS` ago, with the stored idle time (if any). */
function reopened(idleSince?: number) {
  const startedAt = clock.at - 10 * STEP_MS;
  const restored = restoredRegistry({ startedAt, ...(idleSince !== undefined && { idleSince }) });

  return { ...restored, startedAt, world: idleWorld(restored) };
}

describe('seeding a revived agent from a stored time', () => {
  it('keeps a stored time inside the agent’s life', () => {
    const stored = clock.at - 4 * STEP_MS;
    const { world, child } = reopened(stored);

    expect(world.agents.idleSince(child)).toBe(stored);
  });

  it('reads a stored time in the future as now', () => {
    const { world, child } = reopened(clock.at + FAR_MS);

    expect(world.agents.idleSince(child)).toBe(clock.at);
  });

  it('reads a negative stored time as the moment the agent started', () => {
    const { world, child, startedAt } = reopened(-5);

    expect(world.agents.idleSince(child)).toBe(startedAt);
  });

  it('reads a stored time before the agent started as the moment it started', () => {
    const { world, child, startedAt } = reopened(clock.at - 10 * STEP_MS - 100);

    expect(world.agents.idleSince(child)).toBe(startedAt);
  });

  it('starts an agent that was running at the stop at the reopen, not undefined', () => {
    const { world, child, registry } = reopened();

    expect(registry.restoredIdleSince(child)).toBeUndefined();
    expect(registry.get(child)?.state).toBe('idle');
    expect(world.agents.idleSince(child)).toBe(clock.at);
  });

  it('still reads the stored time after the agents were handed out', () => {
    const stored = clock.at - 4 * STEP_MS;
    const { registry, main, child } = restoredRegistry({
      startedAt: clock.at - 10 * STEP_MS,
      idleSince: stored,
    });

    expect(registry.takeRestoredAgents().map((agent) => agent.id)).toEqual([child]);

    const world = idleWorld({ registry, main });

    expect(world.agents.idleSince(child)).toBe(stored);
  });
});

describe('a revived agent an extension adopts', () => {
  it('has its clock dropped by a run and set again when the run idles it', async () => {
    const stored = clock.at - 4 * STEP_MS;
    const { world, child } = reopened(stored);
    const { scope, release } = scopeOver(world);

    const [adopted, ...rest] = scope.adoptRestored();

    expect(adopted?.id).toBe(child);
    expect(rest).toEqual([]);
    expect(world.agents.idleSince(child)).toBe(stored);

    if (!adopted) throw new Error('the agent was adopted');

    const run = scope.runChild(runOf(adopted));

    expect(world.agents.idleSince(child)).toBeUndefined();
    expect(world.agents.isRunning(child)).toBe(true);

    clock.advance(STEP_MS);
    release();
    await run;

    expect(world.agents.idleSince(child)).toBe(clock.at);
    expect(world.agents.isRunning(child)).toBe(false);
  });
});
