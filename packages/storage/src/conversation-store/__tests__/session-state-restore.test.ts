import { describe, expect, it } from 'vitest';
import { CONVERSATION } from '@sheavly/testing/store/store-contract.fake';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import {
  INCONSISTENT_SESSION_MESSAGE,
  RUN_OUTCOMES,
} from '@sheavly/protocol/status/status.constants';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { seedLegacyStream } from '../../testing/legacy-stream.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('session-state-restore-');
const MAIN = sessionIdSchema.parse('main');

function openStore() {
  return new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });
}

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

/** Gives the conversation an old stream of `lines`, in the folder `openStore` lists. */
const seed = (lines: readonly unknown[]) =>
  seedLegacyStream({ conversations: `${temp.path()}/conversations`, id: CONVERSATION, lines });

/** An old stream of a conversation that ran and was closed, ending the way `outcome` says. */
const seedEnded = (outcome: (typeof RUN_OUTCOMES)[number]) =>
  seed([
    updateLine({ seq: 0, type: 'session_idle', session: { state: 'idle' } }),
    updateLine({
      seq: 1,
      type: 'session_ended',
      session: { state: outcome, lastOutcome: outcome, endedAt: 2 },
    }),
  ]);

describe('restoring a conversation’s sessions from an old stream on disk', () => {
  it.each(RUN_OUTCOMES)(
    'brings back a conversation that ended %s idle, with an outcome and no end time',
    async (outcome) => {
      await seedEnded(outcome);

      const resume = await SessionRegistry.readStoredLog(openStore().legacyStream(CONVERSATION));
      const back = new SessionRegistry({ resume });

      expect(back.get(MAIN)).toMatchObject({ state: 'idle', lastOutcome: outcome });
      expect(back.get(MAIN)?.endedAt).toBeUndefined();
    },
  );

  it('refuses a stored update whose session contradicts itself, instead of restoring it', async () => {
    await seedEnded('completed');
    await seed([
      updateLine({
        seq: 2,
        type: 'session_ended',
        session: { state: 'failed', lastOutcome: 'completed', endedAt: 2 },
      }),
    ]);

    // Refused for the contradiction, not for a malformed line: the fixture is the same shape the
    // next test reads, and the message names the check.
    await expect(
      SessionRegistry.readStoredLog(openStore().legacyStream(CONVERSATION)),
    ).rejects.toMatchObject({
      name: 'StoreError',
      message: expect.stringContaining(INCONSISTENT_SESSION_MESSAGE) as string,
    });
  });

  it('still reads a session stored without a last outcome or an end time', async () => {
    await seedEnded('completed');
    await seed([updateLine({ seq: 2, type: 'session_idle', session: { state: 'idle' } })]);

    const resume = await SessionRegistry.readStoredLog(openStore().legacyStream(CONVERSATION));

    expect(resume.sessions.find((session) => session.id === MAIN)).toMatchObject({
      state: 'idle',
    });
  });
});
