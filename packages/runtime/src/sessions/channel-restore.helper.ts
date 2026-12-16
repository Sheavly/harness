import { randomUUID } from 'node:crypto';
import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { ResumedTree } from '../nodes/nodes.types.js';
import { readChannelFacts } from './channel-facts.helper.js';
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
 * Whether a failed tree read is about the DATA (an entry that is damaged, a channel that ends in
 * `closed`, a file the store read and found damaged), which no retry changes, and not about the
 * read (the disk refused it), which may read next time.
 */
function isDataFailure(failure: StoreError): boolean {
  return failure.reason === 'invalid' || failure.damaged;
}

/**
 * What a reopened conversation's registry carries on from, read from its channels: the sessions
 * from the tree (`sessionsOfTree`) and what each live session last reported and answered from the
 * end of its agent channels. What it could not put back or read is counted in `gaps`. The stream is
 * never read.
 * A conversation with no usable tree because of its DATA (none stored, an empty or rootless tree,
 * a damaged entry, one that ends in `closed`) comes back with no sessions, which
 * `gaps.noUsableTree` says: its history is intact, and the host starts a new main session. A tree
 * whose read FAILED (the disk refused it: a `StoreError` that is not `invalid` or damaged) is no
 * data: this throws that error, so the reopen fails, nothing is lost and the next reopen reads the
 * tree again.
 */
export async function readRestoredLog(params: {
  store: Pick<ConversationStore, 'channel'>;
  id: ConversationId;
  resumedTree: ResumedTree | undefined;
}): Promise<StoredLog> {
  const { store, id, resumedTree } = params;

  if (resumedTree && 'failure' in resumedTree && !isDataFailure(resumedTree.failure)) {
    throw resumedTree.failure;
  }

  const resumed = usableTree(resumedTree);

  if (!resumed) {
    return {
      sessions: [],
      openNodes: new Map(),
      lastTokens: [],
      gaps: { lostSessions: 0, factsUnknown: 0, noUsableTree: true },
    };
  }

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
