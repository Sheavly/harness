/**
 * Why an idle sub-agent may not be forgotten (closed), in the order the check looks:
 * `unknown` is not a sub-agent of the registry (a main session, or gone); `not_owner` the caller is
 * not the session that started it (only `closeForgettable` says so); `not_idle` it or a
 * session under it is not idle; `running` a run is in flight on one of them; `group_member` a task
 * of one is held in an `await_tasks` group; `report_pending` a task of one has not had its report
 * delivered; `approval_pending` one waits on an approval; `queued_messages` one has a message
 * waiting in its inbox.
 */
export const FORGET_REFUSALS = [
  'unknown',
  'not_owner',
  'not_idle',
  'running',
  'group_member',
  'report_pending',
  'approval_pending',
  'queued_messages',
] as const;

/**
 * Why a sub-agent is being forgotten: its owner closed it, the owner's or the conversation's
 * count of sub-agents was over its cap, it was idle for too long, or the conversation was short
 * of nodes.
 */
export const FORGET_REASONS = [
  'owner',
  'owner_cap',
  'conversation_cap',
  'idle_time',
  'node_cap',
] as const;
