import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import type { TokenUsage } from '@sheavly/protocol/usage/usage.types';
import { reopenedFromChannels } from '../../testing/reopened-conversation.fake.js';
import { treeConversation } from '../../testing/tree-conversation.fake.js';
import { SessionRegistry } from '../sessions.service.js';
const tokens = (inputTokens: number): TokenUsage => ({
  inputTokens,
  outputTokens: 10,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});
const usage = (value: TokenUsage | null): AgentEvent => ({
  seq: 0,
  type: 'usage',
  usage: { tokens: value },
});

/** A registry with two main sessions, for tests that must keep their numbers apart. */
function twoSessions() {
  const sessions = new SessionRegistry();
  const first = sessions.startMain({ title: 'One' });
  const second = sessions.startMain({ title: 'Two' });

  return { sessions, first, second };
}

describe('a session’s last reported tokens', () => {
  it('is none before any call reported usage', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Chat' });

    expect(sessions.lastTokens(main.id)).toBeUndefined();
  });

  it('is the newest usage event of that session, not a sum and not another session’s', () => {
    const { sessions, first, second } = twoSessions();

    sessions.publish({ sessionId: first.id, event: usage(tokens(100)) });
    sessions.publish({ sessionId: first.id, event: usage(tokens(250)) });
    sessions.publish({ sessionId: second.id, event: usage(tokens(7)) });

    expect(sessions.lastTokens(first.id)).toEqual(tokens(250));
    expect(sessions.lastTokens(second.id)).toEqual(tokens(7));
  });

  it('ignores the call that wrote a summary: its tokens are not the conversation’s context', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Chat' });
    const summary: AgentEvent = {
      seq: 0,
      type: 'usage',
      usage: { tokens: tokens(9_000), purpose: 'summary' },
    };

    sessions.publish({ sessionId: main.id, event: usage(tokens(250)) });
    sessions.publish({ sessionId: main.id, event: summary });
    expect(sessions.lastTokens(main.id)).toEqual(tokens(250));

    // After a checkpoint cleared the count, a late summary event must not bring one back.
    sessions.forgetLastTokens(main.id);
    sessions.publish({ sessionId: main.id, event: summary });
    expect(sessions.lastTokens(main.id)).toBeUndefined();
  });

  it('is cleared by a call that reported none, since the old numbers are stale', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Chat' });

    sessions.publish({ sessionId: main.id, event: usage(tokens(100)) });
    sessions.publish({ sessionId: main.id, event: usage(null) });

    expect(sessions.lastTokens(main.id)).toBeUndefined();
  });

  it('is cleared on request for one session only, since a summary replaced what it described', () => {
    const { sessions, first, second } = twoSessions();

    sessions.publish({ sessionId: first.id, event: usage(tokens(100)) });
    sessions.publish({ sessionId: second.id, event: usage(tokens(7)) });
    sessions.forgetLastTokens(first.id);

    expect(sessions.lastTokens(first.id)).toBeUndefined();
    expect(sessions.lastTokens(second.id)).toEqual(tokens(7));

    sessions.publish({ sessionId: first.id, event: usage(tokens(40)) });
    expect(sessions.lastTokens(first.id)).toEqual(tokens(40));
  });

  it('refuses to clear a session the registry does not know', () => {
    const sessions = new SessionRegistry();
    const other = new SessionRegistry().startMain({ title: 'Elsewhere' });

    expect(() => sessions.forgetLastTokens(other.id)).toThrow();
  });

  it('comes back with a reopened conversation, read from its channels', async () => {
    const world = treeConversation();
    const mainId = world.main.id;

    world.sessions.publish({ sessionId: mainId, event: usage(tokens(100)) });
    world.sessions.publish({ sessionId: mainId, event: usage(tokens(300)) });
    world.sessions.idle({ id: mainId, outcome: 'completed' });

    const reopened = await reopenedFromChannels(world);

    expect(reopened.lastTokens(mainId)).toEqual(tokens(300));
  });
});
