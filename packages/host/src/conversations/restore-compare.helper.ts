import { readHistoryEntries } from '@sheavly/core/store/history-log.helper';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { TreeChannelWriter } from '@sheavly/runtime/nodes/tree-channel-writer.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { RestoreObservation } from './restore-compare.types.js';
import { normalisedSession } from './restore-compare.utils.js';
import { owedAgentReports } from './restored-reports.helper.js';

/**
 * What a registry carrying on from `resume` shows: it writes nothing, and `ids` are the sessions asked about (the live ones and the released ones of both
 * restores, so a session one restore lost and the other kept shows). `at` is the time a sub-agent
 * cut off by a restart is closed at.
 */
async function observeRestore(params: {
  store: ConversationStore;
  id: ConversationId;
  resume: StoredLog;
  ids: readonly SessionId[];
  at: number;
}): Promise<RestoreObservation> {
  const { store, id, ids, at } = params;
  // Without the sessions a reopen goes on with: the stream says nothing of nodes, so both restores
  // end every open sub-agent as the earlier form did, and what is compared is what they read.
  const { openNodes: _goingOn, ...resume } = params.resume;
  const registry = new SessionRegistry({ resume });
  const sessions = registry.list();
  const history = await readHistoryEntries(store.history({ id }));

  return {
    sessions: sessions.map(normalisedSession),
    released: registry.releasedStarts(),
    isReleased: ids.map((session) => [session, registry.isReleased(session)]),
    lastTokens: sessions.map(({ id: session }) => [session, registry.lastTokens(session)]),
    messages: sessions.map(({ id: session }) => [session, registry.messageOf(session)]),
    owed: await owedAgentReports({ store, id, resume, history, at }),
  };
}

/**
 * The same conversation restored twice, once as a reopen used to (reading its stream) and once from
 * its channels (`readRestoredLog`), each as `observeRestore` shows it, with the logs they were made
 * from. Throws when the conversation has no tree channel to restore from, since the second would
 * then be the first again, and when a session's channels could not be read (or hold nothing), since
 * the comparison would not have seen what is missing. It reads and writes nothing of the conversation's; `at` is the same for both.
 */
export async function observeBothRestores(params: {
  store: ConversationStore;
  id: ConversationId;
  at: number;
}) {
  const { store, id, at } = params;
  const resumedTree = await TreeChannelWriter.readStored({ store, id });

  if (!resumedTree || 'failure' in resumedTree) {
    throw new ConversationsError({
      reason: 'storage_failed',
      message: `Conversation ${id} has no tree channel that can be gone on from`,
    });
  }

  const stream = await SessionRegistry.readStoredLog(store.legacyStream(id));
  const channels = await SessionRegistry.readRestoredLog({ store, id, resumedTree });

  // A restore reads what a failing channel holds as unknown and goes on; here that would show as two
  // restores that agree because both lack it.
  if (channels.gaps && channels.gaps.factsUnknown > 0) {
    throw new ConversationsError({
      reason: 'storage_failed',
      message: `Conversation ${id} has ${String(channels.gaps.factsUnknown)} sessions whose channels could not be read`,
    });
  }

  const ids = [stream, channels].flatMap((log) =>
    [...log.sessions, ...(log.released ?? [])].map((session) => session.id),
  );
  const known = [...new Set(ids)];

  return {
    logs: { stream, channels },
    stream: await observeRestore({ store, id, resume: stream, ids: known, at }),
    channels: await observeRestore({ store, id, resume: channels, ids: known, at }),
    lostSubAgents: resumedTree.agents.filter(
      (node) => node.parent !== undefined && !('sessionId' in node),
    ).length,
  };
}
