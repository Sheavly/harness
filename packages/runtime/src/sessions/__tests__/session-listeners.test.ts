import { describe, expect, it } from 'vitest';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { SessionRegistry } from '../sessions.service.js';
import type { FeedRecord } from '../sessions.types.js';
import { STARTED_BY } from '../../testing/sessions.fake.js';
import { mainWorld, textEvent, uncaughtDuring } from '../../testing/run-feed.fake.js';

describe('the updates of the sessions, told to subscribe', () => {
  it('tells every session’s updates in the order they happened', () => {
    const sessions = new SessionRegistry();
    const updates: string[] = [];

    sessions.subscribe((update) => updates.push(`${update.session.title} ${update.type}`));

    const main = sessions.startMain({ title: 'Main' });
    const child = sessions.startChild({
      parentId: main.id,
      startedByCall: STARTED_BY,
      title: 'Child',
    });

    sessions.publish({ sessionId: main.id, event: textEvent('a') });
    sessions.report({ id: child.id, status: 'working' });
    sessions.end({ id: child.id, state: 'completed' });

    // An event is not an update: it is told to the run feed, not here.
    expect(updates).toEqual([
      'Main session_started',
      'Child session_started',
      'Child session_status',
      'Child session_ended',
    ]);
  });

  it('stops telling a listener once it unsubscribes', () => {
    const sessions = new SessionRegistry();
    const updates: string[] = [];
    const stop = sessions.subscribe((update) => updates.push(update.type));

    sessions.startMain({ title: 'Main' });
    stop();
    sessions.startMain({ title: 'Second' });

    expect(updates).toEqual(['session_started']);
  });

  it('keeps a throwing listener from the registry and the other listeners, and still reports it', async () => {
    const sessions = new SessionRegistry();
    const heard: string[] = [];

    sessions.subscribe(() => {
      throw new Error('broken view');
    });
    sessions.subscribe((update) => heard.push(update.type));

    const uncaught = await uncaughtDuring(() => {
      expect(() => sessions.startMain({ title: 'Main' })).not.toThrow();
    });

    expect(heard).toEqual(['session_started']);
    expect(uncaught).toEqual([new Error('broken view')]);
  });
});

describe('the events of the sessions, told to the run feed', () => {
  it('keeps each event as the loop numbered it, and refuses one for an unknown session', () => {
    const { sessions, main, heard } = mainWorld();

    sessions.publish({ sessionId: main.id, event: { seq: 7, type: 'text_delta', text: 'a' } });

    expect(heard).toEqual([
      {
        sessionId: main.id,
        messageId: undefined,
        at: expect.any(Number) as number,
        event: { seq: 7, type: 'text_delta', text: 'a' },
      },
    ]);
    expect(() =>
      sessions.publish({
        sessionId: sessionIdSchema.parse('nope'),
        event: { seq: 0, type: 'text_delta', text: 'a' },
      }),
    ).toThrow('Unknown session nope');
  });

  it('gives listeners a frozen copy, so none can change what the run holds', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const event = { seq: 0, type: 'text_delta' as const, text: 'mine' };
    let received: FeedRecord | undefined;

    sessions.subscribeRun((record) => (received = record));
    sessions.publish({ sessionId: main.id, event });

    expect(received && 'event' in received && received.event).not.toBe(event);
    expect(Object.isFrozen(received)).toBe(true);
    expect(() => {
      if (received && 'event' in received) Object.assign(received.event, { text: 'changed' });
    }).toThrow();
    expect(event.text).toBe('mine');
  });
});
