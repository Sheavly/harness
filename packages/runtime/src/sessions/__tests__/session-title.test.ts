import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SessionId, SessionUpdate } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { describe, expect, it } from 'vitest';
import { SessionError } from '../../errors/sessions.errors.js';
import { SessionRegistry } from '../sessions.service.js';
import { readStoredLog } from '../stored-log.helper.js';

function main() {
  const sessions = new SessionRegistry();
  const { id } = sessions.startMain({ title: 'Conversation' });
  const updates: SessionUpdate[] = [];

  sessions.subscribe((update) => {
    updates.push(update);
  });

  return { sessions, id, updates };
}

/** The title the session’s node holds. */
function nodeTitle(params: { sessions: SessionRegistry; id: SessionId }): string | undefined {
  const nodeId = params.sessions.nodeIdOf(params.id);

  return nodeId === undefined ? undefined : params.sessions.nodes.get(nodeId)?.title;
}

describe('a session’s title', () => {
  it('changes on the session and on its node, and is announced with the new title', () => {
    const { sessions, id, updates } = main();

    sessions.setTitle({ id, title: 'Fix the login bug' });

    expect(sessions.get(id)?.title).toBe('Fix the login bug');
    expect(nodeTitle({ sessions, id })).toBe('Fix the login bug');
    expect(updates.map((update) => update.session.title)).toEqual(['Fix the login bug']);
  });

  it('reads back as given, while its node keeps a copy fit for the wire', () => {
    const { sessions, id } = main();

    sessions.setTitle({ id, title: 'two\nlines' });

    expect(sessions.get(id)?.title).toBe('two\nlines');
    expect(nodeTitle({ sessions, id })).toBe('two lines');
  });

  it('is not announced again for the title it already has', () => {
    const { sessions, id, updates } = main();

    sessions.setTitle({ id, title: 'Same' });
    sessions.setTitle({ id, title: 'Same' });

    expect(updates).toHaveLength(1);
  });

  it('can change while the session is idle between prompts, but not once it ended', () => {
    const { sessions, id } = main();

    sessions.idle({ id, outcome: 'completed' });
    sessions.setTitle({ id, title: 'Idle title' });
    sessions.end({ id, state: 'completed' });
    sessions.setTitle({ id, title: 'Late' });

    expect(sessions.get(id)?.title).toBe('Idle title');
  });

  it('refuses a session nobody started', () => {
    const { sessions } = main();

    expect(() => sessions.setTitle({ id: sessionIdSchema.parse('nobody'), title: 'x' })).toThrow(
      SessionError,
    );
  });

  it('is back after a restore: the last title the session was given', async () => {
    const store = new MemoryConversationStore();
    const conversation = conversationIdSchema.parse('00000000-0000-4000-8000-000000000002');
    const first = new SessionRegistry({ store: store.entries(conversation) });
    const { id } = first.startMain({ title: 'Conversation' });

    first.setTitle({ id, title: 'Titled from the prompt' });
    await first.flushStore();

    const second = new SessionRegistry({
      store: store.entries(conversation),
      resume: await readStoredLog(store.entries(conversation)),
    });

    expect(second.get(id)?.title).toBe('Titled from the prompt');
  });
});
