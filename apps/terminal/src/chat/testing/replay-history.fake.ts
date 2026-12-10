import { followAttached } from '../follow-attached.helper.js';
import type { ChatSession } from '../chat-session.service.js';
import { HISTORY, attachableOver, historyFrames } from './attached-history.fake.js';

/** Test-only: `session` hears the replay of `HISTORY`, as a resumed conversation's chat does; it holds a sub-agent `worker`. */
export async function replayHistory(session: ChatSession): Promise<void> {
  const { conversation } = attachableOver(historyFrames({ replayed: HISTORY }));

  await followAttached({
    conversation,
    session,
    notice: () => undefined,
    signal: new AbortController().signal,
  });
}
