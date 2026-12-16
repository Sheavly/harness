import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { recordLegacyStream } from '../../../testing/reopened-conversation.fake.js';
import { STARTED_BY } from '../../../testing/sessions.fake.js';
import { SessionRegistry } from '../../../sessions/sessions.service.js';
import type { LegacyStreamEntry } from '../stream-form.types.js';
import { readStoredLog } from '../stream-form-stored-log.helper.js';

const MESSAGE = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');
const ASTRA = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31');
const tokens = { inputTokens: 300, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** A conversation that ran in the earlier form: a main session with one sub-agent, as its stream. */
function ranLegacy(params: { childEnds: boolean }) {
  const sessions = new SessionRegistry();
  const entries = recordLegacyStream(sessions);
  const main = sessions.startMain({ title: 'Chat' });
  const child = sessions.startChild({
    parentId: main.id,
    startedByCall: STARTED_BY,
    title: 'Reader',
  });

  sessions.setMessage({ sessionId: main.id, messageId: MESSAGE });
  sessions.setModel({ id: child.id, modelId: ASTRA });
  sessions.setTitle({ id: main.id, title: 'Titled from the prompt' });
  sessions.publish({ sessionId: main.id, event: { seq: 0, type: 'usage', usage: { tokens } } });
  if (params.childEnds) sessions.end({ id: child.id, state: 'completed' });
  sessions.idle({ id: main.id, outcome: 'completed' });

  return { entries, main, child };
}

/** The entries as a reader of the stream yields them: one at a time, in order. */
async function* streamed(entries: readonly LegacyStreamEntry[]): AsyncGenerator<LegacyStreamEntry> {
  yield* entries;
}

/** What the stream reader makes of a stream of the earlier form, and the registry it carries on as. */
async function readLog(entries: readonly LegacyStreamEntry[]) {
  const resume = await readStoredLog(streamed(entries));

  return { resume, sessions: new SessionRegistry({ resume }) };
}

describe('the stream reader that the stream-to-channels steps still use', () => {
  const clock = useFixedClock();

  it('restores the main session idle for its next prompt, with its last title, and each model', async () => {
    const { entries, main, child } = ranLegacy({ childEnds: true });
    const { sessions } = await readLog(entries);

    expect(sessions.restoredMain()).toMatchObject({ id: main.id, depth: 1 });
    expect(sessions.get(main.id)).toMatchObject({
      state: 'idle',
      title: 'Titled from the prompt',
    });
    expect(sessions.get(child.id)).toMatchObject({ state: 'completed', modelId: ASTRA });
    expect(() => sessions.resume(main.id)).not.toThrow();
  });

  it('brings back the last tokens and the message each session answers', async () => {
    const { entries, main } = ranLegacy({ childEnds: true });
    const { resume, sessions } = await readLog(entries);

    expect(sessions.lastTokens(main.id)).toEqual(tokens);
    expect(resume.messageContexts).toEqual([{ sessionId: main.id, messageId: MESSAGE }]);
    expect(sessions.messageOf(main.id)).toBe(MESSAGE);
  });

  it('names no node a session goes on under: a stream has none', async () => {
    const { entries } = ranLegacy({ childEnds: true });

    expect([...(await readLog(entries)).resume.openNodes]).toEqual([]);
  });

  it('settles a sub-agent that was still open as interrupted', async () => {
    const { entries, child } = ranLegacy({ childEnds: false });
    const before = clock.at;

    clock.advance(60_000);

    const { sessions } = await readLog(entries);

    expect(sessions.get(child.id)).toMatchObject({
      state: 'interrupted',
      lastOutcome: 'interrupted',
      endedAt: before + 60_000,
    });
  });

  it('keeps a title as it was given, newline and all', async () => {
    const sessions = new SessionRegistry();
    const entries = recordLegacyStream(sessions);
    const main = sessions.startMain({ title: 'a\nb' });

    sessions.idle({ id: main.id, outcome: 'completed' });

    expect((await readLog(entries)).sessions.get(main.id)?.title).toBe('a\nb');
  });

  it('refuses a stream with a gap, not resuming a conversation with a hole in it', async () => {
    const { entries } = ranLegacy({ childEnds: true });
    const gappy = entries.filter((_, index) => index !== 2);

    await expect(readLog(gappy)).rejects.toBeInstanceOf(StoreError);
  });

  it('puts back a child as released when the cut fell between its parent’s release and its own', async () => {
    const sessions = new SessionRegistry();
    const entries = recordLegacyStream(sessions);
    const main = sessions.startMain({ title: 'Chat' });
    const parent = sessions.startChild({
      parentId: main.id,
      startedByCall: STARTED_BY,
      title: 'Parent',
    });
    const child = sessions.startChild({
      parentId: parent.id,
      startedByCall: STARTED_BY,
      title: 'Child',
    });

    sessions.end({ id: child.id, state: 'completed' });
    sessions.end({ id: parent.id, state: 'completed' });
    sessions.release(parent.id);

    // A crash after the parent's release was written and before its child's: drop the last one.
    const cut = entries.slice(0, entries.findLastIndex(isRelease));
    const { sessions: again } = await readLog(cut);

    expect(again.list().map((session) => session.title)).toEqual(['Chat']);
    expect(again.isReleased(parent.id)).toBe(true);
    expect(again.isReleased(child.id)).toBe(true);
  });
});

const isRelease = (entry: LegacyStreamEntry) =>
  entry.kind === 'update' && entry.update.type === 'session_released';
