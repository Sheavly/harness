import { describe, expect, it } from 'vitest';
import { SessionRegistry } from '../sessions.service.js';
import type { FeedRecord } from '../sessions.types.js';
import { loopBody, loopEventsOf } from '../../testing/loop-events.fake.js';
import { reopenedFromChannels } from '../../testing/reopened-conversation.fake.js';
import { treeConversation } from '../../testing/tree-conversation.fake.js';
import { messageIdSchema, callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';

const first = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');
const second = messageIdSchema.parse('00000000-0000-4000-8000-000000000002');

/** A sub-agent that `parent` starts, as a tool call `launch` does. */
const launchChild = (params: { sessions: SessionRegistry; parent: SessionId }) =>
  params.sessions.startChild({
    parentId: params.parent,
    startedByCall: callIdSchema.parse('launch'),
    title: 'Child',
  });

describe('the message a session answers', () => {
  it('is none before a prompt, the prompt’s message after it, and moves on with the next; a sub-agent keeps the one it started under', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Chat' });

    expect(sessions.messageOf(main.id)).toBeUndefined();

    sessions.setMessage({ sessionId: main.id, messageId: first });

    expect(sessions.messageOf(main.id)).toBe(first);

    const child = launchChild({ sessions, parent: main.id });

    expect(sessions.messageOf(child.id)).toBe(first);

    sessions.setMessage({ sessionId: main.id, messageId: second });

    expect(sessions.messageOf(main.id)).toBe(second);
    expect(sessions.messageOf(child.id)).toBe(first);
    // A session the registry never had answers no message.
    expect(sessions.messageOf(sessionIdSchema.parse('nobody'))).toBeUndefined();
  });
});

describe('session message correlation', () => {
  it('keeps a child’s records linked to its starting message while the main session moves on', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Chat' });
    const records: FeedRecord[] = [];

    sessions.subscribeRun((record) => records.push(record));
    sessions.setMessage({ sessionId: main.id, messageId: first });

    const child = launchChild({ sessions, parent: main.id });

    sessions.setMessage({ sessionId: main.id, messageId: second });
    sessions.publish({
      sessionId: child.id,
      event: { seq: 0, type: 'run_failed', error: 'Late child failure', session: child },
    });
    sessions.publish({
      sessionId: main.id,
      event: { seq: 0, type: 'run_failed', error: 'Main failure', session: main },
    });

    expect(records.map((record) => record.messageId)).toEqual([first, second]);
  });

  it('restores correlation from the channels: each session answers the message its events carry', async () => {
    const world = treeConversation();
    const { sessions, main } = world;

    sessions.setMessage({ sessionId: main.id, messageId: first });

    const child = launchChild({ sessions, parent: main.id });

    // Usage is an event an agent channel stores (a reply's text is an item, told by `publishItem`).
    loopEventsOf({ world, session: child.id })(loopBody.usage());
    sessions.setMessage({ sessionId: main.id, messageId: second });
    loopEventsOf({ world })(loopBody.usage());
    sessions.idle({ id: main.id, outcome: 'completed' });

    const restored = await reopenedFromChannels(world);

    expect(restored.messageOf(main.id)).toBe(second);
    expect(restored.messageOf(child.id)).toBe(first);
    expect(restored.restoredMain()?.id).toBe(main.id);
  });
});
