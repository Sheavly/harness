import { describe, expect, it } from 'vitest';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { titleSessionFrom } from '../titling.helper.js';

describe('titling a conversation whose main session is gone', () => {
  it('returns no title and does not throw, so a send whose run began cannot fail on it', async () => {
    const { conversations } = scriptedConversations({
      store: new MemoryConversationStore(),
      replies: [say('ok')],
    });
    const live = conversations.get(await conversations.start());
    const gone = {
      ...live,
      harness: {
        ...live.harness,
        mainSession: { ...live.harness.mainSession, id: sessionIdSchema.parse('released') },
      },
    };

    expect(titleSessionFrom({ live: gone, typed: 'a prompt' })).toBeUndefined();
    expect(titleSessionFrom({ live, typed: 'a prompt' })).toBe('a prompt');
  });
});
