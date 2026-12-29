import { describe, expect, it } from 'vitest';
import { storedConversationSchema } from '@sheavly/protocol/store/store.validator';
import { conversationSummarySchema } from '@sheavly/protocol/server/server.validator';
import { listedConversations } from '../listed-conversations.utils.js';

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const stored = (n: number, updatedAt: number) =>
  storedConversationSchema.parse({
    id: idOf(n),
    title: `stored ${String(n)}`,
    modelId: idOf(900),
    effort: 'medium',
    workspace: '/work',
    profile: idOf(901),
    status: 'closed',
    startedAt: 1,
    updatedAt,
  });

const running = (n: number, startedAt: number, busy = false) =>
  conversationSummarySchema.parse({
    id: idOf(n),
    title: `running ${String(n)}`,
    session: idOf(800 + n),
    running: busy,
    startedAt,
  });

describe('the list of conversations', () => {
  it('lists a stored conversation once, running when the server runs it, and the newest first', () => {
    const lines = listedConversations({
      stored: [stored(1, 10), stored(2, 30)],
      live: [running(2, 5, true)],
    });

    expect(lines.map(({ id }) => id)).toEqual([idOf(2), idOf(1)]);
    expect(lines[0]).toMatchObject({ running: true, working: true, title: 'running 2' });
    expect(lines[1]).toMatchObject({ running: false, working: false, title: 'stored 1' });
  });

  it('lists a running conversation the store does not have yet', () => {
    const lines = listedConversations({ stored: [stored(1, 10)], live: [running(7, 50)] });

    expect(lines.map(({ id, stored: kept }) => [id, kept === undefined])).toEqual([
      [idOf(7), true],
      [idOf(1), false],
    ]);
  });

  it('lists nothing for nothing', () => {
    expect(listedConversations({ stored: [], live: [] })).toEqual([]);
  });
});
