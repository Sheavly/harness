import { WORK_IS_SUB_AGENT } from './tasks.constants.js';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { RunningTask } from '@sheavly/protocol/notice/notice.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { TaskId, TaskInfo, TaskKind, TaskStatus } from '@sheavly/protocol/task/task.types';
import type { Entry } from './tasks.types.js';

/** Whether `id` is a canonical id (`t1`, `t42`, never `t0` or `t01`) below `nextId`. */
export function isIssued(params: { id: TaskId; nextId: number }): boolean {
  const digits = /^t([1-9]\d*)$/.exec(params.id)?.[1];

  return digits !== undefined && Number(digits) < params.nextId;
}

/**
 * What the model is told about an id the caller has no task for: one that never existed, one
 * another session owns, or one already reported and released. The three read alike, so an id
 * reveals nothing about another session's tasks.
 */
export function missingTaskMessage(id: TaskId): string {
  return `No task with id ${id}: it does not exist, or it was already reported and released`;
}

/** The snapshot of a task that has just started, before it has produced output. */
export function runningInfo(params: {
  id: TaskId;
  callId: CallId | undefined;
  /** The session the work runs. Kept only on sub-agent work: a command that named one runs none. */
  agentSessionId: SessionId | undefined;
  command: string;
  description: string;
  kind: TaskKind;
  startedAt: number;
}): TaskInfo {
  const { id, callId, agentSessionId, command, description, kind, startedAt } = params;

  return {
    id,
    ...(callId ? { callId } : {}),
    ...(agentSessionId !== undefined && WORK_IS_SUB_AGENT[kind] && { agentSessionId }),
    command,
    description,
    kind,
    status: 'running',
    startedAt,
    output: '',
  };
}

/** The registry's record of a task that has just started: running, not silenced, not notified. */
export function newEntry(params: {
  info: TaskInfo;
  controller: AbortController;
  sessionId: SessionId | undefined;
  backgroundKind: TaskKind;
  nodeId: NodeId;
  sharesNode: boolean;
}): Entry {
  return { ...params, settled: Promise.resolve(), silent: false };
}

/**
 * The status a task settles with. A run that reported success finished, even if a cancel aborted
 * its signal before the settle ran: the registry cannot see whether the resolve or the abort came
 * first, only the result. Any other end after an abort is a cancel. A run that ignores the abort
 * and then succeeds is recorded as completed.
 */
export function settledStatus(params: { status: TaskStatus; aborted: boolean }): TaskStatus {
  const { status, aborted } = params;

  if (status === 'completed') return status;

  return aborted ? 'cancelled' : status;
}

/**
 * A running task's metadata-only snapshot. `group` is the task's group's first requested ID, given
 * only when the caller may see the group, with `groupNode` the node of that member when it is
 * known; otherwise the reason falls back to the description. `nodeId` is the node the task is.
 */
export function runningTaskOf(params: {
  info: TaskInfo;
  nodeId: NodeId;
  group: TaskId | undefined;
  groupNode: NodeId | undefined;
}): RunningTask {
  const { info, nodeId, group, groupNode } = params;

  return {
    id: info.id,
    nodeId,
    title: info.description,
    reason: group ? (info.reason ?? info.description) : info.description,
    startedAt: info.startedAt,
    ...(group && { group }),
    ...(group && groupNode !== undefined && { groupNode }),
  };
}
