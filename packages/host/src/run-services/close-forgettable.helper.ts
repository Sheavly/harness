import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { ApprovalRegistry } from '@sheavly/runtime/approvals/approvals.service';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import type { ClosedAgents } from './closed-agents.service.js';
import type { IdleAgents } from './idle-agents.service.js';
import type { ClosedAgent, CloseOutcome, ForgetReason } from './idle-agents.types.js';
import { forgettable } from './never-forget.helper.js';
import { subtreeOf } from './subtree-of.helper.js';

/**
 * `id` and every session under it as they are now, parents first, before closing drops them. A
 * listed session always has a node (the registry links the two when it starts or restores a
 * session, and lists only linked ones), so the skip of one without is only the type's `undefined`
 * and no sub-agent is left out of the list or the record in practice.
 */
function closedBy(params: {
  id: SessionId;
  reason: ForgetReason;
  registry: SessionRegistry;
}): ClosedAgent[] {
  const { id, reason, registry } = params;
  const members = subtreeOf({ id, registry });

  return registry.list().flatMap((session) => {
    if (!members.has(session.id) || !('parentId' in session)) return [];

    const nodeId = registry.nodeIdOf(session.id);

    if (nodeId === undefined) return [];

    return [{ id: session.id, nodeId, title: session.title, ownerId: session.parentId, reason }];
  });
}

/**
 * Closes sub-agent `id` and every session under it, all or nothing, for the session `ownerId`, which
 * must be the one that started `id` (its `parentId`): any other caller is refused as `not_owner`
 * and nothing changes, so no caller can close an agent it did not start. The sessions under an
 * owned root close with it and are reported with their own parent as `ownerId`. An id that is no
 * sub-agent is `unknown`. Then the never-forget check runs and a refusal changes nothing. The
 * titles are read before closing, since a released session is gone from the registry. After a
 * successful close each closed agent's node and reason go into `closed`, readable by the owner and
 * its ancestors; a refusal records nothing. Synchronous, so nothing can start work on the agent
 * between the check and the close. Nothing in the host calls it yet.
 *
 * Should the registry still decline after the check passed, it is reported as `running`: the
 * registry's own refusal is a member running or work open below, which the check covers, so this
 * is only a guard against the two drifting apart.
 */
export function closeForgettable(params: {
  id: SessionId;
  ownerId: SessionId;
  reason: ForgetReason;
  registry: SessionRegistry;
  tasks: TaskRegistry;
  approvals: ApprovalRegistry;
  agents: IdleAgents;
  closed: ClosedAgents;
}): CloseOutcome {
  const { id, ownerId, reason, registry } = params;
  const root = registry.get(id);

  if (root && 'parentId' in root && root.parentId !== ownerId) return { refused: 'not_owner' };

  const check = forgettable(params);

  if (!check.ok) return { refused: check.reason };

  const closed = closedBy({ id, reason, registry });
  // The owner and its ancestors, read while they are all still there: they are who may ask later.
  const ownerIds = registry.lineage(ownerId).map((session) => session.id);

  if (!registry.closeAgent(id)) return { refused: 'running' };

  for (const agent of closed) {
    params.closed.record({ nodeId: agent.nodeId, reason: agent.reason, ownerIds });
  }

  return { closed };
}
