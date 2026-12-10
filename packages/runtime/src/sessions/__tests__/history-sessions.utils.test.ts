import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { HistoryLog } from '@sheavly/core/store/store.types';
import { readOnlyLogOf, sessionsUnder } from '../history-sessions.utils.js';
import { SessionRegistry } from '../sessions.service.js';

/** Main with two sub-agents, `left` and `right`, and `grand`, which `left` started. */
function tree() {
  const registry = new SessionRegistry();
  const main = registry.startMain({ title: 'Main' });
  const start = (params: { parentId: SessionId; title: string }) =>
    registry.startChild({ ...params, startedByCall: callIdSchema.parse(params.title) });
  const left = start({ parentId: main.id, title: 'left' });
  const right = start({ parentId: main.id, title: 'right' });
  const grand = start({ parentId: left.id, title: 'grand' });

  return { registry, main, left, right, grand };
}

const idsOf = (found: { id: SessionId }[]) => found.map((session) => session.id);

/** A store whose logs hold nothing, noting which session was asked for and whether as the main one. */
function recordingLogs() {
  const asked: { session: SessionId; main: boolean }[] = [];
  const logOf = (params: { session: SessionId; main: boolean }): HistoryLog => {
    asked.push(params);

    return {
      append: () => Promise.resolve(),
      async *read() {
        yield* [];
      },
    };
  };

  return { asked, logOf };
}

describe('sessionsUnder', () => {
  it('gives the root and every session under it at any depth, the main one first', () => {
    const { registry, main, left, right, grand } = tree();
    const found = sessionsUnder({ registry, root: main.id });

    expect(idsOf(found)[0]).toBe(main.id);
    expect(idsOf(found).toSorted()).toEqual([main.id, left.id, right.id, grand.id].toSorted());
    expect(found[0]).toMatchObject({ main: true });
    expect(found.slice(1).every((session) => !session.main)).toBe(true);
  });

  it('gives a branch its own sessions only, and nothing for a session that never was', () => {
    const { registry, left, right, grand } = tree();

    expect(idsOf(sessionsUnder({ registry, root: left.id })).toSorted()).toEqual(
      [left.id, grand.id].toSorted(),
    );
    expect(idsOf(sessionsUnder({ registry, root: right.id }))).toEqual([right.id]);
    expect(sessionsUnder({ registry, root: sessionIdSchema.parse('nobody') })).toEqual([]);
  });

  it.each([
    ['a released session', ['grand'], 'grand'],
    // Releasing `left` releases `grand` with it: a released parent whose child is released too.
    ['a chain of released sessions', ['grand', 'left'], 'left'],
  ] as const)(
    'keeps %s, in the same place, under the sessions above it and out of every other branch',
    (_name, ended, released) => {
      const world = tree();
      const { registry, main, left, right, grand } = world;
      // What every session sees under it, in order: the release must change none of it.
      const seen = () =>
        [main, left, right, grand].map((root) => idsOf(sessionsUnder({ registry, root: root.id })));
      const before = seen();

      for (const name of ended) registry.end({ id: world[name].id, state: 'completed' });

      expect(registry.releaseAgent(world[released].id)).toBe(true);
      expect(seen()).toEqual(before);
    },
  );
});

describe('readOnlyLogOf', () => {
  it('opens the log of a session under the caller, as the main one only for the main session', () => {
    const { registry, main, left } = tree();
    const { asked, logOf } = recordingLogs();

    expect(readOnlyLogOf({ registry, sessionId: main.id, target: main.id, logOf })).toBeDefined();
    expect(readOnlyLogOf({ registry, sessionId: main.id, target: left.id, logOf })).toBeDefined();
    expect(asked).toEqual([
      { session: main.id, main: true },
      { session: left.id, main: false },
    ]);
  });

  it('hands out a log that can be read and nothing else', () => {
    const { registry, main } = tree();
    const log = readOnlyLogOf({
      registry,
      sessionId: main.id,
      target: main.id,
      logOf: recordingLogs().logOf,
    });

    expect(Object.keys(log ?? {})).toEqual(['read']);
  });

  it('opens nothing for a session above, beside or outside the caller, so the store is never asked', () => {
    const { registry, main, left, right, grand } = tree();
    const { asked, logOf } = recordingLogs();
    const never = sessionIdSchema.parse('nobody');

    for (const [sessionId, target] of [
      [left.id, main.id],
      [left.id, right.id],
      [grand.id, left.id],
      [left.id, never],
      [never, left.id],
    ] as const) {
      expect(readOnlyLogOf({ registry, sessionId, target, logOf })).toBeUndefined();
    }

    expect(asked).toEqual([]);
  });
});
