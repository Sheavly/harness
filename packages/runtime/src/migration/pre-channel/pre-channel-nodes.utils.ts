import { RUN_OUTCOMES, NODE_STATE_OF_OUTCOME } from '@sheavly/protocol/status/status.constants';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { RunOutcome, SessionId, SessionInfo } from '@sheavly/protocol/session/session.types';
import type { LegacyStreamEntry } from '../../format-steps/stream-to-channels/stream-form.types.js';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import type { NodeRecord } from '../../nodes/nodes.types.js';
import { newNodeRecord } from '../../nodes/nodes.utils.js';
import { NODE_KIND_OF_WORK } from '../../tasks/tasks.constants.js';
import type { NodeEnd, SessionFallback, SessionRelease } from './pre-channel.types.js';

/** The snapshot of a session an entry carries, when the entry is one of the session's own changes. */
export function snapshotOf(entry: LegacyStreamEntry): SessionInfo | undefined {
  if (entry.kind !== 'update') return undefined;

  const { update } = entry;

  return update.type === 'session_released' || update.type === 'session_message'
    ? undefined
    : update.session;
}

/** The release an entry announces, when it is a session's `session_released`. */
export function releaseOf(entry: LegacyStreamEntry): SessionRelease | undefined {
  if (entry.kind !== 'update' || entry.update.type !== 'session_released') return undefined;

  const { session } = entry.update;

  return {
    session: {
      id: session.id,
      startedAt: session.startedAt,
      ...('parentId' in session && { parentId: session.parentId }),
    },
    seq: entry.seq,
    at: entry.at,
  };
}

/** Whether a session state is how a run ended (the session is over), and not `running` or `idle`. */
const isRunOutcome = (state: string): state is RunOutcome =>
  (RUN_OUTCOMES as readonly string[]).includes(state);

/** The end a session that ended in the stream has: the state its outcome gives. */
export function endOfEndedSession(params: { info: SessionInfo; at: number }): NodeEnd | undefined {
  const { info, at } = params;

  if (!isRunOutcome(info.state)) return undefined;

  return {
    state: NODE_STATE_OF_OUTCOME[info.state],
    endedAt: info.endedAt ?? at,
    outcome: info.state,
  };
}

/**
 * The end a conversation that was closed gives an agent still idle when the stream stops: the one a
 * live close gives, which is how its last run ended (`completed` when it kept none).
 */
export function endOfIdleSession(params: { info: SessionInfo; at: number }): NodeEnd {
  const outcome = params.info.lastOutcome ?? 'completed';

  return { state: NODE_STATE_OF_OUTCOME[outcome], endedAt: params.at, outcome };
}

/** The end of a node nobody saw end: `lost`, keeping the outcome it had and no more. */
export function endOfLostNode(params: { outcome?: RunOutcome | undefined; at: number }): NodeEnd {
  const { outcome, at } = params;

  return { state: 'lost', endedAt: at, ...(outcome !== undefined && { outcome }) };
}

/**
 * How a session ends as a node when only its last snapshot is known, as a reopen would leave it: as
 * it ended, as a live close ends an idle one, or lost when it was still running.
 */
export function endOfStoredSession(params: { info: SessionInfo; at: number }): NodeEnd {
  const { info, at } = params;
  const ended = endOfEndedSession({ info, at: info.endedAt ?? at });

  if (ended) return ended;

  return info.state === 'idle'
    ? endOfIdleSession({ info, at })
    : endOfLostNode({ outcome: info.lastOutcome, at });
}

/**
 * The node an agent session is: the snapshot `info` it carried, or, for a session that never
 * carried one, what the conversation's index says of a main agent. `state` is where it is (running
 * or idle) unless `end` says it ended. The registry opens every node running, so an `opened` entry
 * is built with `running`.
 */
export function agentNode(params: {
  id: NodeId;
  session: SessionId;
  parent: NodeId | undefined;
  info: SessionInfo | undefined;
  startedAt: number;
  fallback: SessionFallback;
  state: 'running' | 'idle';
  end?: NodeEnd | undefined;
}): NodeRecord {
  const { id, session, parent, info, startedAt, fallback, state, end } = params;
  const main = parent === undefined;
  const spawnedBy = info && 'startedByCall' in info ? info.startedByCall : undefined;
  const outcome = end ? end.outcome : info?.lastOutcome;

  return newNodeRecord({
    id,
    kind: 'agent',
    sessionId: session,
    title: info?.title ?? (main ? fallback.title : ''),
    state: end ? end.state : state,
    startedAt,
    parent,
    spawnedBy,
    status: info?.status,
    modelId: info ? info.modelId : fallback.modelId,
    effort: info ? info.effort : fallback.effort,
    endedAt: end?.endedAt,
    lastOutcome: outcome,
  });
}

/** The node a command or a service is: running, or ended as `end` says. */
export function workNode(params: {
  id: NodeId;
  parent: NodeId | undefined;
  task: TaskInfo;
  end: NodeEnd | undefined;
}): NodeRecord {
  const { id, parent, task, end } = params;

  return newNodeRecord({
    id,
    kind: NODE_KIND_OF_WORK[task.kind],
    title: task.description,
    state: end ? end.state : 'running',
    startedAt: task.startedAt,
    parent,
    spawnedBy: task.callId,
    endedAt: end?.endedAt,
  });
}

/** The end of a task the stream saw settle: its status, at the time it says. */
export function endOfSettledTask(task: TaskInfo): NodeEnd {
  const state = task.status === 'running' ? 'lost' : task.status;

  return { state, endedAt: task.endedAt ?? task.startedAt };
}
