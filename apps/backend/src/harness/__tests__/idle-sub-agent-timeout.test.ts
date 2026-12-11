/**
 * The time an idle sub-agent may stay idle reaches the host from the backend: an idle one past it
 * is closed by the timer, there is no timer without the setting, and shutting the harness down
 * clears it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { ConversationOrder } from '@sheavly/runtime/nodes/conversation-order.service';
import { NodeIds } from '@sheavly/runtime/nodes/node-ids.service';
import { conversationId } from '@sheavly/runtime/testing/stored-conversation.fake';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { useBackendRuns } from '../../testing/backend-run.fake.js';
import { scopeProbe } from '../../testing/scope-probe.fake.js';

const open = useBackendRuns();
const clock = useFixedClock();
const TIMEOUT_MS = 8000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A run whose probe started one sub-agent under the main session, which then went idle. */
async function runWithIdleSubAgent(idleSubAgentTimeoutMs: number | undefined) {
  const probe = scopeProbe({ name: 'alpha' });
  const harness = await open({ extensions: [probe.extension], idleSubAgentTimeoutMs });
  const child = probe.scopes().child.startChild({
    parentId: harness.mainSession.id,
    startedByCall: callIdSchema.parse('call'),
    title: 'agent',
  });

  harness.sessions.idle({ id: child.id, outcome: 'completed' });

  return { harness, child };
}

describe('the time an idle sub-agent may stay idle, from the backend’s option to the host', () => {
  it('closes an idle sub-agent past it, and stops looking when the harness shuts down', async () => {
    const { harness, child } = await runWithIdleSubAgent(TIMEOUT_MS);

    clock.advance(TIMEOUT_MS);
    vi.advanceTimersByTime(TIMEOUT_MS);

    expect(harness.sessions.isReleased(child.id)).toBe(true);

    const timers = vi.getTimerCount();

    await harness.shutdown();

    expect(vi.getTimerCount()).toBeLessThan(timers);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves no timer behind when the harness cannot be built', async () => {
    const twin = scopeProbe({ name: 'alpha' });
    const same = scopeProbe({ name: 'alpha' });

    await expect(
      open({ extensions: [twin.extension, same.extension], idleSubAgentTimeoutMs: TIMEOUT_MS }),
    ).rejects.toThrow();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('closes a stale idle sub-agent of a reopened conversation when it opens, with the time given', async () => {
    const mainId = sessionIdSchema.parse('stored-main');
    const childId = sessionIdSchema.parse('stored-child');
    const main: SessionInfo = {
      id: mainId,
      rootId: mainId,
      depth: 1,
      title: 'Main',
      state: 'idle',
      lastOutcome: 'completed',
      startedAt: clock.at - 100 * TIMEOUT_MS,
    };
    const child: SessionInfo = {
      id: childId,
      rootId: mainId,
      parentId: mainId,
      startedByCall: callIdSchema.parse('stored-call'),
      depth: 2,
      title: 'Child',
      state: 'idle',
      lastOutcome: 'completed',
      startedAt: clock.at - 100 * TIMEOUT_MS,
    };
    const store = new MemoryConversationStore();
    const harness = await open({
      extensions: [],
      idleSubAgentTimeoutMs: TIMEOUT_MS,
      resume: {
        sessions: [main, child],
        lastTokens: [],
        openNodes: new Map([
          [mainId, nodeIdSchema.parse('a1')],
          [childId, nodeIdSchema.parse('a2')],
        ]),
        idleSince: new Map([[childId, clock.at - 50 * TIMEOUT_MS]]),
      },
      channels: {
        order: new ConversationOrder(),
        log: (channel: string) => store.channel({ id: conversationId, channel }),
        reopened: true as const,
        ids: new NodeIds(2),
      },
    });

    expect(harness.sessions.isReleased(childId)).toBe(true);
    expect(harness.sessions.get(mainId)?.state).toBe('idle');
  });

  it('leaves it alone with no time given', async () => {
    const { harness, child } = await runWithIdleSubAgent(undefined);

    clock.advance(1_000_000_000);
    vi.advanceTimersByTime(1_000_000_000);

    expect(harness.sessions.isReleased(child.id)).toBe(false);
  });
});
