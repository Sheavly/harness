import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SessionRegistry } from '../sessions.service.js';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import type { FeedRecord } from '../sessions.types.js';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import {
  completedEvent,
  cutToolItemOf,
  itemIdOf,
  toolResultOf,
  reasoningItemOf,
  toolItemOf,
  toolStarted,
} from '../../testing/item-events.fake.js';
import { itemWorld, openLines, publishItem } from '../../testing/item-world.fake.js';
import {
  completedItemOf,
  deeplyNestedInput,
  delta,
  itemsOf,
  messageIdOf,
  messageStarted,
  startChildOf,
  toolCompleted,
  uncaughtDuring,
  uncopiableInput,
  worldWithChild,
} from '../../testing/run-feed.fake.js';
import { entriesOf } from '../../testing/stored-conversation.fake.js';

useFixedClock();

describe("SessionRegistry's item path on the run feed", () => {
  it('tells subscribers each item in the order it was published, with its session id', () => {
    const { sessions, main, child, heard } = worldWithChild();
    const [first, second, third] = [messageStarted(), delta('a'), delta('b')];

    sessions.publishItem({ sessionId: main.id, event: first });
    sessions.publishItem({ sessionId: child.id, event: second });
    sessions.publishItem({ sessionId: main.id, event: third });

    expect(heard.map((record) => record.sessionId)).toEqual([main.id, child.id, main.id]);
    expect(itemsOf(heard)).toEqual([first, second, third]);
  });

  it('adds the user message the session is associated with, and none when there is none', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const heard: FeedRecord[] = [];
    const event = delta('a');

    sessions.subscribeRun((record) => heard.push(record));
    sessions.publishItem({ sessionId: main.id, event });
    sessions.setMessage({ sessionId: main.id, messageId: messageIdOf() });
    sessions.publishItem({ sessionId: main.id, event });

    expect(heard.map((record) => record.messageId)).toEqual([undefined, messageIdOf()]);
  });

  it('gives a sub-agent the message of the prompt that started it', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });

    sessions.setMessage({ sessionId: main.id, messageId: messageIdOf() });

    const child = startChildOf({ sessions, parentId: main.id });
    const heard: FeedRecord[] = [];

    sessions.subscribeRun((record) => heard.push(record));
    sessions.publishItem({ sessionId: child.id, event: delta('a') });

    expect(heard.map((record) => record.messageId)).toEqual([messageIdOf()]);
  });

  it('tells a listener nothing more once it has unsubscribed', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const heard: string[] = [];
    const stop = sessions.subscribeRun((record) =>
      heard.push(...itemsOf([record]).map((i) => i.type)),
    );

    sessions.publishItem({ sessionId: main.id, event: messageStarted() });
    stop();
    sessions.publishItem({ sessionId: main.id, event: delta('a') });

    expect(heard).toEqual(['item_started']);
  });

  it('drops an item for an unknown session and tells no one, where publish refuses an event', () => {
    const sessions = new SessionRegistry();
    const unknown = sessionIdSchema.parse(randomUUID());
    const heard: FeedRecord[] = [];

    sessions.subscribeRun((record) => heard.push(record));

    expect(() =>
      sessions.publish({ sessionId: unknown, event: { seq: 0, type: 'text_delta', text: 'a' } }),
    ).toThrow(expect.objectContaining({ reason: 'unknown_session', sessionId: unknown }));
    expect(() => sessions.publishItem({ sessionId: unknown, event: delta('a') })).not.toThrow();
    expect(heard).toEqual([]);
  });

  it('drops an item for a released session, and goes on telling the others', () => {
    const { sessions, main, child, heard } = worldWithChild();

    sessions.end({ id: child.id, state: 'completed' });
    sessions.release(child.id);

    expect(() => sessions.publishItem({ sessionId: child.id, event: delta('a') })).not.toThrow();
    expect(() =>
      sessions.publish({ sessionId: child.id, event: { seq: 0, type: 'text_delta', text: 'a' } }),
    ).toThrow(expect.objectContaining({ reason: 'session_released', sessionId: child.id }));
    sessions.publishItem({ sessionId: main.id, event: delta('b') });

    expect(heard.map((record) => record.sessionId)).toEqual([main.id]);
  });

  it('copies nothing while no one listens, and does once someone does', async () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const uncopiable = toolCompleted(uncopiableInput());
    const heard: FeedRecord[] = [];

    const withoutListener = await uncaughtDuring(() =>
      expect(() => sessions.publishItem({ sessionId: main.id, event: uncopiable })).not.toThrow(),
    );

    sessions.subscribeRun((record) => heard.push(record));

    const withListener = await uncaughtDuring(() =>
      expect(() => sessions.publishItem({ sessionId: main.id, event: uncopiable })).not.toThrow(),
    );

    expect(withoutListener).toEqual([]);
    expect(withListener).toEqual([]);
    expect(heard).toHaveLength(1);
    expect(completedItemOf(heard[0])).toMatchObject({ omitted: { input: 1 } });
  });

  it.each([
    [
      'an input that holds a function',
      toolItemOf(1, { input: uncopiableInput() }),
      cutToolItemOf({ result: toolResultOf(), omitted: { input: 1 } }),
    ],
    [
      'an input nested 100,000 levels deep',
      toolItemOf(1, { input: deeplyNestedInput() }),
      cutToolItemOf({ result: toolResultOf(), omitted: { input: 1 } }),
    ],
    [
      'a result whose artifacts hold a function',
      toolItemOf(1, {
        result: { ...toolResultOf(), artifacts: [{ kind: 'x', run: uncopiableInput() }] },
      }),
      cutToolItemOf({ omitted: { input: 1, result: 1 } }),
    ],
    [
      'reasoning whose opaque state holds a function',
      reasoningItemOf({ n: 1, data: uncopiableInput() }),
      { kind: 'reasoning', id: itemIdOf(1), reason: 'completed', omitted: 1 },
    ],
  ])(
    'tells every listener, complete and in order, an item with %s, degraded and marked omitted',
    async (_title, broken, degraded) => {
      const sessions = new SessionRegistry();
      const main = sessions.startMain({ title: 'Main' });
      const heard: FeedRecord[] = [];
      const alsoHeard: FeedRecord[] = [];
      const [before, after] = [delta('a'), delta('b')];

      sessions.subscribeRun((record) => heard.push(record));
      sessions.subscribeRun((record) => alsoHeard.push(record));

      const uncaught = await uncaughtDuring(() => {
        sessions.publishItem({ sessionId: main.id, event: before });
        expect(() =>
          sessions.publishItem({ sessionId: main.id, event: completedEvent(broken) }),
        ).not.toThrow();
        sessions.publishItem({ sessionId: main.id, event: after });
      });

      expect(uncaught).toEqual([]);
      expect(itemsOf(heard)).toEqual([before, { type: 'item_completed', item: degraded }, after]);
      expect(alsoHeard).toEqual(heard);
      expect(heard.every((record) => Object.isFrozen(record))).toBe(true);
      expect(Object.isFrozen(completedItemOf(heard[1]))).toBe(true);
    },
  );

  it('stores an uncopiable completed item with omitted markers and closes it in the snapshot', async () => {
    const world = itemWorld();

    publishItem({ world, event: toolStarted(1) });
    expect(openLines(world)).toEqual(['start tool_call #1 read_file']);

    publishItem({
      world,
      event: completedEvent(toolItemOf(1, { input: uncopiableInput() })),
    });

    const entries = await entriesOf({ world, channel: world.channel });

    expect(openLines(world)).toEqual([]);
    expect(entries.map((entry) => entry.type)).toEqual(['opened', 'item']);
    expect(entries[1]).toMatchObject({
      type: 'item',
      item: { kind: 'tool_call', omitted: { input: 1 } },
    });
    expect(entries[1]?.item).not.toHaveProperty('input');
    expect(world.writer.failure).toBeUndefined();
  });

  it('hands every listener a frozen copy: the run’s own objects cannot be changed through it', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const input = { path: 'a.ts', lines: [1, 2] };
    const heard: FeedRecord[][] = [[], []];
    const event = toolCompleted(input);

    heard.forEach((list) => sessions.subscribeRun((record) => list.push(record)));
    sessions.publishItem({ sessionId: main.id, event });

    const [first] = heard[0] ?? [];
    const told = completedItemOf(first);

    expect(Object.isFrozen(first)).toBe(true);
    expect(told?.kind === 'tool_call' ? told.input : undefined).toEqual(input);
    expect(told?.kind === 'tool_call' ? told.input : undefined).not.toBe(input);
    expect(Object.isFrozen(told?.kind === 'tool_call' ? told.input : undefined)).toBe(true);
    expect(Object.isFrozen(input)).toBe(false);
    // Both heard the same copy, which nobody can change.
    expect(heard[0]?.[0]).toBe(heard[1]?.[0]);
  });

  it('never puts an item in the combined stream, its log or its numbering', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const live: StreamEntry[] = [];

    sessions.subscribeEntries((entry) => live.push(entry));

    const before = { next: sessions.nextSeq(), retained: sessions.retainedEntries };

    sessions.publishItem({ sessionId: main.id, event: messageStarted() });
    sessions.publishItem({ sessionId: main.id, event: delta('a') });

    const replayed: StreamEntry[] = [];

    sessions.subscribeEntries((entry) => replayed.push(entry), { replay: true });

    expect(live).toEqual([]);
    expect({ next: sessions.nextSeq(), retained: sessions.retainedEntries }).toEqual(before);
    expect(replayed.map((entry) => entry.seq)).toEqual([0]);
    expect(sessions.lastTokens(main.id)).toBeUndefined();
  });
});
