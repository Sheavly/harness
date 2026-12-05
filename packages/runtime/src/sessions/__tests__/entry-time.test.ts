import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { SessionRegistry } from '../sessions.service.js';
import { delta, textEvent } from '../../testing/run-feed.fake.js';

describe('the time a run feed record carries', () => {
  const clock = useFixedClock();

  it('stamps each event and item with the moment it was published, in order', () => {
    const sessions = new SessionRegistry();
    const times: number[] = [];

    sessions.subscribeRun((record) => times.push(record.at));

    const main = sessions.startMain({ title: 'Main' });

    clock.advance(250);
    sessions.publish({ sessionId: main.id, event: textEvent('a') });
    clock.advance(1_000);
    sessions.publishItem({ sessionId: main.id, event: delta('b') });

    expect(times).toEqual([clock.at - 1_000, clock.at]);
  });

  it('stamps a session with the same clock, so a UI can order the two', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });

    clock.advance(3_000);
    sessions.end({ id: main.id, state: 'completed' });

    expect(sessions.get(main.id)).toMatchObject({
      startedAt: clock.at - 3_000,
      endedAt: clock.at,
    });
  });
});
