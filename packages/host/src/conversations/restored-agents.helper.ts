import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import { isMainSession } from '@sheavly/protocol/session/session.utils';
import type { StoredLog } from '@sheavly/runtime/sessions/sessions.types';
import { MAX_SCOPE_CHILDREN } from '../run-services/run-services.constants.js';
import { readBoundedHistory } from './bounded-history.helper.js';
import { RESTORED_HISTORY_LIMITS } from './conversations.constants.js';
import type {
  HistoryReadLimits,
  RestoredAgentHistory,
  RestoredHistoryLimits,
  StoredChannelsProblem,
} from './conversations.types.js';
import { isAppendOnly, repairHistory, tellProblem } from './conversations.utils.js';

/** A history read for a reopen, with the bytes it measured; `over` when it broke `limits`. */
type RepairedRead = { history: RestoredAgentHistory; bytes: number } | 'over' | undefined;

/**
 * Sub-agent `session`'s stored history, repaired the way the main history is (a placeholder for
 * every tool call that never returned), `over` when it breaks `limits`, or none when it cannot be
 * read or has a call with no result before later entries, which an append-only log cannot repair.
 * Throws what is not a `StoreError`.
 */
async function readRepaired(params: {
  store: ConversationStore;
  id: ConversationId;
  session: SessionId;
  at: number;
  limits: HistoryReadLimits;
}): Promise<RepairedRead> {
  const { store, id, session, at, limits } = params;

  try {
    const read = await readBoundedHistory({ log: store.history({ id, session }), limits });

    if (!read) return 'over';

    const messages = repairHistory({ messages: read.messages, at });

    return isAppendOnly({ logged: read.messages, repaired: messages })
      ? { history: { session, logged: read.messages.length, messages }, bytes: read.bytes }
      : undefined;
  } catch (caughtError) {
    if (caughtError instanceof StoreError) return undefined;

    throw caughtError;
  }
}

/**
 * `sessions` with every parent before its children, whatever order they are stored in: by how many
 * ancestors each has among them, the stored order kept within a level. A parent that is not among
 * them, or a loop of parents, ends the count.
 */
function parentsFirst(sessions: readonly SessionInfo[]): SessionInfo[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const depthOf = (session: SessionInfo): number => {
    const seen = new Set<SessionId>();
    let depth = 0;
    let current: SessionInfo | undefined = session;

    while (current && 'parentId' in current && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.parentId);

      if (current) depth++;
    }

    return depth;
  };

  return sessions
    .map((session) => ({ session, depth: depthOf(session) }))
    .toSorted((first, second) => first.depth - second.depth)
    .map(({ session }) => session);
}

/**
 * `openNodes` without the sessions in `unreadable` and every session started under them, at any
 * depth and whatever order the sessions are stored in, which cannot go on from a parent that does
 * not.
 */
export function withoutUnder(params: {
  openNodes: ReadonlyMap<SessionId, NodeId>;
  sessions: StoredLog['sessions'];
  unreadable: ReadonlySet<SessionId>;
}): Map<SessionId, NodeId> {
  const { openNodes, sessions, unreadable } = params;
  const dropped = new Set(unreadable);
  const kept = new Map(openNodes);
  let grew = true;

  while (grew) {
    grew = false;

    for (const session of sessions) {
      if ('parentId' in session && dropped.has(session.parentId) && !dropped.has(session.id)) {
        dropped.add(session.id);
        grew = true;
      }
    }
  }

  for (const session of dropped) kept.delete(session);

  return kept;
}

/** What is left of the total history budget, which each read is also held to. */
function limitsFor(params: { each: HistoryReadLimits; left: HistoryReadLimits }) {
  const { each, left } = params;

  return { entries: Math.min(each.entries, left.entries), bytes: Math.min(each.bytes, left.bytes) };
}

/**
 * The stored histories of the sub-agents a reopen goes on with (`resume.openNodes`), repaired so a
 * run can continue from them and the keeper can append what the repair added, and the log to go on
 * from. At most `MAX_SCOPE_CHILDREN` sub-agents are gone on with, parents first (by depth, whatever
 * the stored order); the rest end as they would have, nothing under them is gone on with either,
 * and their histories are never read. A sub-agent whose history cannot be read, or is over
 * `limits.each` (`MAX_RESTORED_AGENT_HISTORY_ENTRIES`, `MAX_RESTORED_AGENT_HISTORY_BYTES`), is not
 * gone on with, nor is anything under it: it ends as it would have, told to `onProblem` by
 * session, since a run cannot continue from a history that is not there, and the log's
 * `openNodes` no longer names it. Once the histories read together would pass `limits.total`, the
 * sub-agents not read yet are not gone on with either, and told the same way.
 */
export async function readRestoredAgentHistories(params: {
  store: ConversationStore;
  id: ConversationId;
  resume: StoredLog;
  at: number;
  onProblem?: ((problem: StoredChannelsProblem) => void) | undefined;
  limits?: RestoredHistoryLimits | undefined;
}): Promise<{ agents: RestoredAgentHistory[]; resume: StoredLog }> {
  const { store, id, resume, at, onProblem, limits = RESTORED_HISTORY_LIMITS } = params;
  const { openNodes } = resume;

  if (!openNodes) return { agents: [], resume };

  const read: RestoredAgentHistory[] = [];
  // Every session not gone on with, and so everything started under it.
  const dropped = new Set<SessionId>();
  const left = { ...limits.total };
  let exhausted = false;

  for (const session of parentsFirst(resume.sessions)) {
    if (isMainSession(session) || !openNodes.has(session.id)) continue;

    const parentDropped = 'parentId' in session && dropped.has(session.parentId);

    if (read.length >= MAX_SCOPE_CHILDREN || parentDropped) {
      dropped.add(session.id);
      continue;
    }

    const result: RepairedRead = exhausted
      ? undefined
      : await readRepaired({
          store,
          id,
          session: session.id,
          at,
          limits: limitsFor({ each: limits.each, left }),
        });

    if (result && result !== 'over') {
      read.push(result.history);
      left.entries -= result.history.logged;
      left.bytes -= result.bytes;
      continue;
    }

    // Past the total, nothing after it is read: the budget, not one history, is what ran out.
    exhausted ||=
      result === 'over' && (left.entries < limits.each.entries || left.bytes < limits.each.bytes);
    dropped.add(session.id);
    tellProblem({
      onProblem,
      problem: { id, kind: 'agent_history_unreadable', session: session.id },
    });
  }

  if (dropped.size === 0) return { agents: read, resume };

  const kept = withoutUnder({ openNodes, sessions: resume.sessions, unreadable: dropped });

  return {
    agents: read.filter(({ session }) => kept.has(session)),
    resume: { ...resume, openNodes: kept },
  };
}
