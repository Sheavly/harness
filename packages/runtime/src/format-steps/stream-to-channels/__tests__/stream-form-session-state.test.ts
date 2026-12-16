import { describe, expect, it } from 'vitest';
import {
  INCONSISTENT_SESSION_MESSAGE,
  RUN_OUTCOMES,
} from '@sheavly/protocol/status/status.constants';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { SessionRegistry } from '../../../sessions/sessions.service.js';
import { textFilesOf } from '../../../testing/text-files.fake.js';
import { strictStreamEntries } from '../stream-form-lines.helper.js';
import { readStoredLog } from '../stream-form-stored-log.helper.js';

const MAIN = sessionIdSchema.parse('main');

/** A stored update line about the main session, `session` laid over a minimal valid one. */
function updateLine(params: {
  seq: number;
  type: 'session_idle' | 'session_ended';
  session: Record<string, unknown>;
}) {
  return {
    seq: params.seq,
    sessionId: MAIN,
    at: params.seq,
    kind: 'update',
    update: {
      type: params.type,
      session: { id: MAIN, rootId: MAIN, depth: 1, title: 'Chat', startedAt: 0, ...params.session },
    },
  };
}

/** What the step reads of an old stream of `lines`, as a registry could carry on from it. */
const readLog = (lines: readonly unknown[]) =>
  readStoredLog(
    strictStreamEntries(
      textFilesOf({
        files: { 'stream.jsonl': `${lines.map((line) => JSON.stringify(line)).join('\n')}\n` },
      }),
    ),
  );

/** The lines of a conversation that ran and was closed, ending the way `outcome` says. */
const endedLines = (outcome: (typeof RUN_OUTCOMES)[number]) => [
  updateLine({ seq: 0, type: 'session_idle', session: { state: 'idle' } }),
  updateLine({
    seq: 1,
    type: 'session_ended',
    session: { state: outcome, lastOutcome: outcome, endedAt: 2 },
  }),
];

describe('restoring a conversation’s sessions from an old stream', () => {
  it.each(RUN_OUTCOMES)(
    'brings back a conversation that ended %s idle, with an outcome and no end time',
    async (outcome) => {
      const back = new SessionRegistry({ resume: await readLog(endedLines(outcome)) });

      expect(back.get(MAIN)).toMatchObject({ state: 'idle', lastOutcome: outcome });
      expect(back.get(MAIN)?.endedAt).toBeUndefined();
    },
  );

  it('refuses a stored update whose session contradicts itself, instead of restoring it', async () => {
    const lines = [
      ...endedLines('completed'),
      updateLine({
        seq: 2,
        type: 'session_ended',
        session: { state: 'failed', lastOutcome: 'completed', endedAt: 2 },
      }),
    ];

    // Refused for the contradiction, not for a malformed line: the fixture is the same shape the
    // next test reads, and the message names the check.
    await expect(readLog(lines)).rejects.toMatchObject({
      name: 'StoreError',
      message: expect.stringContaining(INCONSISTENT_SESSION_MESSAGE) as string,
    });
  });

  it('still reads a session stored without a last outcome or an end time', async () => {
    const lines = [
      ...endedLines('completed'),
      updateLine({ seq: 2, type: 'session_idle', session: { state: 'idle' } }),
    ];
    const resume = await readLog(lines);

    expect(resume.sessions.find((session) => session.id === MAIN)).toMatchObject({
      state: 'idle',
    });
  });
});
