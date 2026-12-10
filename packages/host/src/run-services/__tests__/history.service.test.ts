import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ExtensionUndeclaredError } from '@sheavly/extension/errors/manifest.errors';
import { ScopeDeactivatedError } from '@sheavly/extension/errors/scopes.errors';
import { HISTORY } from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { scopeRun } from '../../testing/scope-run.fake.js';
import type { HistoryAccess } from '../run-services.types.js';

const reader = (name: string, grants: string[]) => ({ name, requires: [HISTORY.name], grants });

/** A store whose log of each session holds one entry that names it, and a note of which logs were asked for. */
function storeOfLogs() {
  const asked: { session: SessionId; main: boolean }[] = [];
  const access: HistoryAccess = {
    logOf: ({ session, main }) => {
      asked.push({ session, main });

      return {
        append: async () => undefined,
        async *read(from = 0) {
          if (from === 0) {
            yield {
              seq: 0,
              entry: {
                role: 'user' as const,
                id: messageIdSchema.parse(randomUUID()),
                content: `the history of ${session}`,
                at: 1,
              },
            };
          }
        },
      };
    },
  };

  return { access, asked };
}

/** What a log holds, as text: the one entry `storeOfLogs` writes. A missing log fails the test. */
async function textsOf(
  log: { read(from?: number): AsyncIterable<{ entry: unknown }> } | undefined,
) {
  if (!log) throw new Error('the session has no log to read');

  const texts: string[] = [];

  for await (const record of log.read()) {
    const { entry } = record;

    if (typeof entry === 'object' && entry !== null && 'content' in entry) {
      texts.push(String(entry.content));
    }
  }

  return texts;
}

/** Main with two sub-agents, `left` and `right`, and a sub-agent `grand` that `left` started. */
async function runWithHistory(grants = ['history:read']) {
  const { access, asked } = storeOfLogs();
  const run = scopeRun({ historyAccess: access });
  const main = run.harness.mainSession.id;
  const sessions = run.harness.sessions;
  const start = (params: { parentId: SessionId; title: string }) =>
    sessions.startChild({ ...params, startedByCall: callIdSchema.parse(params.title) });
  const left = start({ parentId: main, title: 'left' });
  const right = start({ parentId: main, title: 'right' });
  const grand = start({ parentId: left.id, title: 'grand' });

  await run.activate([reader('h', grants)]);

  return { run, asked, main, left, right, grand, history: run.servicesOf('h').get(HISTORY) };
}

const idsOf = (found: { id: SessionId }[]) => found.map((session) => session.id).toSorted();

describe('the history service', () => {
  it('shows a session itself and every session under it, at any depth, the main one first', async () => {
    const { main, left, right, grand, history } = await runWithHistory();
    const found = history.sessions(main);

    expect(idsOf(found)).toEqual([main, left.id, right.id, grand.id].toSorted());
    expect(found[0]).toMatchObject({ id: main, main: true });
    expect(found.slice(1).every((session) => !session.main)).toBe(true);
  });

  it('shows a sub-agent its own branch only, and reads another branch as a session that never was', async () => {
    const { main, left, right, grand, history } = await runWithHistory();

    expect(idsOf(history.sessions(left.id))).toEqual([left.id, grand.id].toSorted());
    expect(idsOf(history.sessions(right.id))).toEqual([right.id]);
    expect(history.log({ sessionId: left.id, target: right.id })).toBeUndefined();
    // Its own ancestor is not under it either.
    expect(history.log({ sessionId: left.id, target: main })).toBeUndefined();
    expect(history.log({ sessionId: left.id, target: sessionIdSchema.parse('nobody') })).toBe(
      undefined,
    );
    expect(history.sessions(sessionIdSchema.parse('nobody'))).toEqual([]);
  });

  it('still shows a released session to the sessions above it, and to no other', async () => {
    const { run, main, left, right, grand, history } = await runWithHistory();

    run.harness.sessions.end({ id: grand.id, state: 'completed' });

    expect(run.harness.sessions.releaseAgent(grand.id)).toBe(true);
    expect(idsOf(history.sessions(main))).toEqual([main, left.id, right.id, grand.id].toSorted());
    expect(idsOf(history.sessions(left.id))).toEqual([left.id, grand.id].toSorted());
    expect(history.log({ sessionId: right.id, target: grand.id })).toBeUndefined();
    expect(await textsOf(history.log({ sessionId: main, target: grand.id }))).toEqual([
      `the history of ${grand.id}`,
    ]);
  });

  it('asks the store for the log of the main session as the main one, and of a sub-agent as not', async () => {
    const { asked, main, left, history } = await runWithHistory();

    history.log({ sessionId: main, target: main });
    history.log({ sessionId: main, target: left.id });

    expect(asked).toEqual([
      { session: main, main: true },
      { session: left.id, main: false },
    ]);
  });

  it('hands out a log that can be read and nothing else', async () => {
    const { main, history } = await runWithHistory();
    const log = history.log({ sessionId: main, target: main });

    expect(Object.keys(log ?? {})).toEqual(['read']);
    expect(await textsOf(log)).toEqual([`the history of ${main}`]);
  });

  it('refuses each verb without history:read, naming the extension and the grant', async () => {
    const { main, history } = await runWithHistory([]);
    const verbs = [
      () => history.sessions(main),
      () => history.log({ sessionId: main, target: main }),
    ];

    for (const verb of verbs) {
      expect(verb).toThrow(ExtensionUndeclaredError);
      expect(verb).toThrow(/h.*history:read/s);
    }
  });

  it('is not provided when the app gives no history access', async () => {
    const run = scopeRun();

    await run.activate([
      { ...reader('h', ['history:read']), requires: [], optional: [HISTORY.name] },
    ]);

    expect(run.servicesOf('h').find(HISTORY)).toBeUndefined();
  });

  it('holds nothing that writes, and is frozen', async () => {
    const { history } = await runWithHistory();

    for (const name of ['logOf', 'append', 'store', 'access']) {
      expect(name in history).toBe(false);
    }

    expect(Object.isFrozen(history)).toBe(true);
  });

  it('throws deactivated after the host stops the extension', async () => {
    const { access } = storeOfLogs();
    const run = scopeRun({ historyAccess: access });
    const { deactivate } = await run.activate([reader('h', ['history:read'])]);
    const history = run.servicesOf('h').get(HISTORY);

    await deactivate();

    expect(() => history.sessions(run.harness.mainSession.id)).toThrow(ScopeDeactivatedError);
  });
});
