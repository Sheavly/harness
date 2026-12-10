import { randomUUID } from 'node:crypto';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { ResumedTree } from '../nodes/nodes.types.js';
import { readChannelFacts } from './channel-facts.helper.js';
import { readStoredLog } from './stored-log.helper.js';
import type { SessionMessage, SessionTokens, StoredLog } from './sessions.types.js';
import { sessionsOfTree } from './tree-sessions.utils.js';

/** A tree the sessions can be read from: it was stored, can be gone on from, and held a main agent. */
function usableTree(
  resumed: ResumedTree | undefined,
): Extract<ResumedTree, { tree: unknown }> | undefined {
  if (!resumed || 'failure' in resumed) return undefined;

  // The agents the channel ever held, not the bounded tree: it may have dropped the root's node.
  return resumed.agents.some((node) => node.parent === undefined) ? resumed : undefined;
}

/**
 * What a reopened conversation's registry carries on from, read from its channels: the sessions
 * from the tree (`sessionsOfTree`) and what each live session last reported and answered from the
 * end of its agent channels. What it could not put back or read is counted in `gaps`. The stream is
 * not read.
 * A conversation with no readable tree (never given channels, or one that cannot be gone on from)
 * is read from its stream of the earlier form (`readStoredLog`), the only reopen that reads it.
 */
export async function readRestoredLog(params: {
  store: Pick<ConversationStore, 'legacyStream' | 'channel'>;
  id: ConversationId;
  resumedTree: ResumedTree | undefined;
}): Promise<StoredLog> {
  const { store, id } = params;
  const resumed = usableTree(params.resumedTree);

  if (!resumed) return readStoredLog(store.legacyStream(id));

  const restored = sessionsOfTree({
    agents: resumed.agents,
    released: resumed.released,
    stateSince: resumed.stateSince,
    freshMainId: () => sessionIdSchema.parse(randomUUID()),
  });
  const { facts, unknown } = await readChannelFacts({ store, id, nodesOf: restored.nodesOf });
  const lastTokens: SessionTokens[] = [];
  const messageContexts: SessionMessage[] = [];

  for (const [sessionId, found] of facts) {
    if (found.usage?.tokens) lastTokens.push({ sessionId, tokens: found.usage.tokens });
    if (found.messageId) messageContexts.push({ sessionId, messageId: found.messageId });
  }

  return {
    sessions: restored.sessions,
    ...(restored.released.length > 0 && { released: restored.released }),
    openNodes: restored.openNodes,
    ...(restored.idleSince.size > 0 && { idleSince: restored.idleSince }),
    lastTokens,
    ...(messageContexts.length > 0 && { messageContexts }),
    ...((restored.lost > 0 || unknown > 0) && {
      gaps: { lostSessions: restored.lost, factsUnknown: unknown },
    }),
  };
}
