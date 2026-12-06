import { describe, expect, it } from 'vitest';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { SessionRegistry } from '../sessions.service.js';
import { mainWorld, textEvent, typesOf } from '../../testing/run-feed.fake.js';

/** What publishes, under `main`, a `run_failed` whose required `error` cannot even be read. */
const publishUncopiable = (params: { sessions: SessionRegistry; main: SessionRef }) => () =>
  params.sessions.publish({
    sessionId: params.main.id,
    event: {
      seq: 0,
      type: 'run_failed',
      get error(): string {
        throw new TypeError('a getter of the value');
      },
      session: params.main,
    },
  });

describe('a publish the run feed cannot copy', () => {
  it('throws unpublishable_event for the session while someone listens, and tells no one of it', () => {
    const { sessions, main, heard } = mainWorld();

    expect(publishUncopiable({ sessions, main })).toThrow(
      expect.objectContaining({ reason: 'unpublishable_event', sessionId: main.id }),
    );
    expect(heard).toEqual([]);
  });

  it('goes on telling the publishes after it: the queue is not stuck', () => {
    const { sessions, main, heard } = mainWorld();

    sessions.publish({ sessionId: main.id, event: textEvent('before') });
    expect(publishUncopiable({ sessions, main })).toThrow(
      expect.objectContaining({ reason: 'unpublishable_event' }),
    );
    sessions.publish({ sessionId: main.id, event: textEvent('after') });

    expect(typesOf(heard)).toEqual(['event:text_delta', 'event:text_delta']);
    expect(heard.map((record) => ('event' in record ? record.event : undefined))).toEqual([
      textEvent('before'),
      textEvent('after'),
    ]);
  });

  it('does not throw when no one listens, since nothing is copied', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });

    expect(publishUncopiable({ sessions, main })).not.toThrow();
  });
});
