import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import { RunFeed } from '../run-feed.service.js';
import { SessionRegistry } from '../sessions.service.js';
import type { FeedRecord } from '../sessions.types.js';
import { loopBody, loopEventsOf } from '../../testing/loop-events.fake.js';
import {
  delta,
  mainWorld,
  messageIdOf,
  messageStarted,
  textEvent,
  typesOf,
  uncaughtDuring,
  worldWithChild,
} from '../../testing/run-feed.fake.js';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';

const clock = useFixedClock();

describe('the order of the run feed', () => {
  it('tells events and items in one order, the order they were published in', () => {
    const { sessions, main, heard } = mainWorld();

    sessions.publishItem({ sessionId: main.id, event: messageStarted() });
    sessions.publish({ sessionId: main.id, event: textEvent('a') });
    sessions.publishItem({ sessionId: main.id, event: delta('a') });
    sessions.publish({ sessionId: main.id, event: { seq: 1, type: 'text_delta', text: 'b' } });

    expect(typesOf(heard)).toEqual([
      'item:item_started',
      'event:text_delta',
      'item:item_delta',
      'event:text_delta',
    ]);
  });

  it('stamps an event with the time and message of its publish, once for every listener', () => {
    const { sessions, main, heard } = mainWorld();
    const alsoHeard: FeedRecord[] = [];

    // The first listener moves the clock as it hears the record: a second reading of the time for
    // the next listener would show.
    sessions.subscribeRun(() => clock.advance(10));
    sessions.subscribeRun((record) => alsoHeard.push(record));
    sessions.setMessage({ sessionId: main.id, messageId: messageIdOf() });
    clock.advance(500);

    const published = clock.at;

    sessions.publish({ sessionId: main.id, event: textEvent('a') });

    expect(heard).toHaveLength(1);
    expect(alsoHeard).toEqual(heard);
    expect(heard[0]).toMatchObject({ at: published, messageId: messageIdOf() });

    sessions.publish({ sessionId: main.id, event: textEvent('b') });

    expect(alsoHeard[1]).toMatchObject({ at: published + 10 });
  });

  it('stamps an item with the moment it was published, and none with no listener', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const heard: FeedRecord[] = [];

    sessions.publishItem({ sessionId: main.id, event: delta('a') });
    sessions.subscribeRun((record) => heard.push(record));
    clock.advance(40);
    sessions.publishItem({ sessionId: main.id, event: delta('b') });

    expect(heard.map((record) => record.at)).toEqual([clock.at]);
  });

  it('gives an event, not an item, the done without its messages', () => {
    const { sessions, main, heard } = mainWorld();

    loopEventsOf({ world: { sessions, main } })(loopBody.done(main));

    const [record] = heard;

    expect(record && 'event' in record ? record.event : undefined).not.toHaveProperty('messages');
  });

  it('tells a publish from inside a listener after the record being told, to every listener', () => {
    const { sessions, main } = worldWithChild();
    const first: string[] = [];
    const second: string[] = [];
    let nested = false;

    sessions.subscribeRun((record) => {
      first.push(typesOf([record])[0] ?? '');

      if (nested || !('item' in record)) return;

      nested = true;
      sessions.publish({ sessionId: main.id, event: textEvent('nested') });
    });
    sessions.subscribeRun((record) => second.push(typesOf([record])[0] ?? ''));
    sessions.publishItem({ sessionId: main.id, event: messageStarted() });
    sessions.publishItem({ sessionId: main.id, event: delta('after') });

    // Depth first, the second listener would have heard the nested event before the item.
    const order = ['item:item_started', 'event:text_delta', 'item:item_delta'];

    expect(first).toEqual(order);
    expect(second).toEqual(order);
  });

  it('tells an event published from inside the hearing of an event after it', () => {
    const { sessions, main } = mainWorld();
    const fed: string[] = [];
    let nested = false;

    sessions.subscribeRun((record) => {
      if (!('event' in record) || record.event.type !== 'text_delta') return;

      fed.push(record.event.text);

      if (nested) return;

      nested = true;
      sessions.publish({ sessionId: main.id, event: textEvent('inner') });
    });
    sessions.publish({ sessionId: main.id, event: textEvent('outer') });

    expect(fed).toEqual(['outer', 'inner']);
  });

  it('keeps a throwing listener from the publisher and the other listeners, and still reports it', async () => {
    const { sessions, main, heard } = mainWorld();
    const before: string[] = [];

    sessions.subscribeRun(() => {
      throw new Error('broken view');
    });
    sessions.subscribeRun((record) => before.push(typesOf([record])[0] ?? ''));

    const uncaught = await uncaughtDuring(() => {
      expect(() =>
        sessions.publishItem({ sessionId: main.id, event: messageStarted() }),
      ).not.toThrow();
      expect(() => sessions.publish({ sessionId: main.id, event: textEvent('a') })).not.toThrow();
    });

    expect(heard).toHaveLength(2);
    expect(before).toEqual(['item:item_started', 'event:text_delta']);
    expect(uncaught).toEqual([new Error('broken view'), new Error('broken view')]);
  });

  it('goes on telling the records queued behind a nested publish when a listener throws', async () => {
    const { sessions, main } = mainWorld();
    const heard: string[] = [];
    let nested = false;

    sessions.subscribeRun((record) => {
      if (!nested) {
        nested = true;
        sessions.publish({ sessionId: main.id, event: textEvent('nested') });
        throw new Error('broken after queueing');
      }

      heard.push(typesOf([record])[0] ?? '');
    });

    const uncaught = await uncaughtDuring(() => {
      sessions.publishItem({ sessionId: main.id, event: messageStarted() });
      sessions.publishItem({ sessionId: main.id, event: delta('later') });
    });

    // The listener skipped the first record it was told (it threw), and heard the nested one and
    // the next publish: the queue was not left stuck.
    expect(heard).toEqual(['event:text_delta', 'item:item_delta']);
    expect(uncaught).toEqual([new Error('broken after queueing')]);
  });

  it('tells a listener that stopped while a record was being told nothing more of it', () => {
    const { sessions, main } = mainWorld();
    const heard: string[] = [];
    const stops: (() => void)[] = [];

    sessions.subscribeRun(() => {
      for (const stop of stops) stop();
    });
    stops.push(sessions.subscribeRun((record) => heard.push(typesOf([record])[0] ?? '')));
    sessions.publishItem({ sessionId: main.id, event: messageStarted() });
    sessions.publishItem({ sessionId: main.id, event: delta('a') });

    expect(heard).toEqual([]);
  });

  it('refuses an event of an unknown session and tells no one', () => {
    const { sessions, heard } = mainWorld();
    const unknown = sessionIdSchema.parse('no-such-session');

    expect(() => sessions.publish({ sessionId: unknown, event: textEvent('a') })).toThrow(
      expect.objectContaining({ reason: 'unknown_session' }),
    );
    expect(heard).toEqual([]);
  });
});

describe('what the run feed copies', () => {
  const stamp = { sessionId: sessionIdSchema.parse('s'), messageId: undefined, at: 1 };

  it('copies an event only while someone listens', () => {
    const feed = new RunFeed();
    let reads = 0;
    const event: EntryEvent = {
      seq: 0,
      type: 'text_delta',
      get text() {
        reads += 1;

        return 'a';
      },
    };

    feed.publish({ ...stamp, event });
    expect(reads).toBe(0);

    const heard: FeedRecord[] = [];

    feed.subscribe((told) => heard.push(told));
    feed.publish({ ...stamp, event });

    expect(reads).toBeGreaterThan(0);
    expect(heard).toHaveLength(1);
    expect(Object.isFrozen(heard[0])).toBe(true);
  });

  it('degrades an event it cannot copy, leaving out what cannot be, and does not fail', () => {
    const feed = new RunFeed();
    const heard: FeedRecord[] = [];
    const artifacts = [{ kind: 'x', run: () => undefined }];
    const event = entryEventSchema.parse({ seq: 0, ...loopBody.toolResult(), artifacts });

    feed.subscribe((told) => heard.push(told));

    expect(() => feed.publish({ ...stamp, event })).not.toThrow();
    expect(heard).toHaveLength(1);
    // Only the property that cannot be copied is left out: the artifact keeps its `kind`.
    expect(heard[0]).toMatchObject({
      event: { type: 'tool_result', seq: 0, artifacts: [{ kind: 'x' }] },
    });
    expect(Object.isFrozen(heard[0])).toBe(true);
  });

  it('refuses an event whose required part cannot be copied, and tells no one', () => {
    const feed = new RunFeed();
    const heard: FeedRecord[] = [];
    const event: EntryEvent = {
      seq: 0,
      type: 'run_failed',
      get error(): string {
        throw new TypeError('a getter of the value');
      },
      session: { id: stamp.sessionId, rootId: stamp.sessionId, depth: 1 },
    };

    feed.subscribe((told) => heard.push(told));

    expect(() => feed.publish({ ...stamp, event })).toThrow(
      expect.objectContaining({ reason: 'unpublishable_event', sessionId: stamp.sessionId }),
    );
    expect(heard).toEqual([]);
  });
});
