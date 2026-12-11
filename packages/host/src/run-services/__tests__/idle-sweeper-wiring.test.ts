import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHILD_SESSIONS } from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { scopeRun } from '../../testing/scope-run.fake.js';

const clock = useFixedClock();
const TIMEOUT_MS = 8000;
const owner = { name: 'a', requires: [CHILD_SESSIONS.name], grants: ['sub-agent:create'] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A run of the app's services with the time limit, and one sub-agent that went idle in it. */
async function runWithIdleAgent(params: { timeoutMs?: number; signal?: AbortSignal }) {
  const run = scopeRun({
    ...(params.timeoutMs !== undefined && { idleSubAgentTimeoutMs: params.timeoutMs }),
    ...(params.signal && { signal: params.signal }),
  });

  await run.activate([owner]);

  const child = run
    .servicesOf('a')
    .get(CHILD_SESSIONS)
    .startChild({
      parentId: run.harness.mainSession.id,
      startedByCall: callIdSchema.parse('call'),
      title: 'idle',
    });

  run.harness.sessions.idle({ id: child.id, outcome: 'completed' });

  return { run, child };
}

describe('the time an idle sub-agent may stay idle, from runServices', () => {
  it('closes an idle sub-agent past it, and the run’s signal stops the timer', async () => {
    const lifetime = new AbortController();
    const { run, child } = await runWithIdleAgent({
      timeoutMs: TIMEOUT_MS,
      signal: lifetime.signal,
    });

    expect(vi.getTimerCount()).toBe(1);

    clock.advance(TIMEOUT_MS);
    vi.advanceTimersByTime(TIMEOUT_MS);

    expect(run.harness.sessions.isReleased(child.id)).toBe(true);

    lifetime.abort();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('has no time limit and no timer unless one is given', async () => {
    const { run, child } = await runWithIdleAgent({});

    expect(vi.getTimerCount()).toBe(0);
    clock.advance(1_000_000_000);
    vi.advanceTimersByTime(1_000_000_000);

    expect(run.harness.sessions.isReleased(child.id)).toBe(false);
  });
});
