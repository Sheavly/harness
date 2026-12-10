import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { ApprovalRegistry } from '@sheavly/runtime/approvals/approvals.service';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import type { ForgetCheck, ForgetRefusal } from './idle-agents.types.js';
import type { IdleAgents } from './idle-agents.service.js';
import { subtreeOf } from './subtree-of.helper.js';

type Parts = {
  registry: SessionRegistry;
  tasks: TaskRegistry;
  approvals: ApprovalRegistry;
  agents: IdleAgents;
};

/** The refusal for one member that is not idle or has a run in flight, if any. */
function refusedForState(params: { members: Set<SessionId> } & Parts): ForgetRefusal | undefined {
  const { members, registry, agents } = params;

  for (const member of members) {
    if (registry.get(member)?.state !== 'idle') return 'not_idle';

    if (agents.isRunning(member)) return 'running';
  }

  return undefined;
}

/** A task of the subtree holds its report back: in a group, or not yet delivered. */
function refusedForTasks(params: { members: Set<SessionId> } & Parts): ForgetRefusal | undefined {
  const owed = params.tasks
    .list()
    .filter((task) => task.agentSessionId !== undefined && params.members.has(task.agentSessionId));

  if (owed.some((task) => task.reason !== undefined)) return 'group_member';

  return owed.length > 0 ? 'report_pending' : undefined;
}

/**
 * Whether sub-agent `id` may be forgotten: it and every session under it (closing closes them
 * too) must be idle with no run in flight, no task whose report is owed (a task held in a group
 * first), no approval waiting and no queued message. An extension notice in an outbox does not
 * count. Stricter than the scope's own `close`: any member that is not idle, an ended descendant
 * not released yet included, refuses (`not_idle`); a finished task whose result is not released yet
 * is still `report_pending`, and a grouped one not released yet `group_member`. Read-only; the
 * caller closes in the same synchronous step so nothing changes between.
 */
export function forgettable(params: { id: SessionId } & Parts): ForgetCheck {
  const { id, registry, approvals } = params;

  const root = registry.get(id);

  if (!root || !('parentId' in root)) return { ok: false, reason: 'unknown' };

  const members = subtreeOf({ id, registry });
  const stateRefusal = refusedForState({ ...params, members });

  if (stateRefusal) return { ok: false, reason: stateRefusal };

  const taskRefusal = refusedForTasks({ ...params, members });

  if (taskRefusal) return { ok: false, reason: taskRefusal };

  const asked = approvals
    .pending()
    .some((request) => request.sessionId !== undefined && members.has(request.sessionId));

  if (asked) return { ok: false, reason: 'approval_pending' };

  if ([...members].some((member) => registry.hasMessages(member))) {
    return { ok: false, reason: 'queued_messages' };
  }

  return { ok: true };
}
