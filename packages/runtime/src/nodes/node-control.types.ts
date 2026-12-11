import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';

/**
 * What an agent does to the work of a node it started, by the node's id, for the `node:control`
 * grant. Every call is about the session it names (`sessionId`, the caller), and acts only on a
 * node whose work that session started: a node of another branch, one whose work another session
 * owns, one that is released and one with no work read alike, as nothing. No call exposes a task
 * id or a registry; the host resolves the node to its work.
 */
export type NodeControl = {
  /**
   * Stops the work of the node `id` and waits for it to exit, silently (the agent that asks knows).
   * Undefined when the session did not start it, or the node has no work to stop.
   */
  cancel(params: { sessionId: SessionId; id: NodeId }): Promise<TaskInfo | undefined>;
  /**
   * Stops the work of the node `id` to correct it, not to end it: a sub-agent's run then leaves its
   * node open, with the history it had. Undefined when the session did not start it, or the node
   * has no work to stop.
   */
  interrupt(params: { sessionId: SessionId; id: NodeId }): Promise<TaskInfo | undefined>;
  /**
   * Holds the results of the work of `ids` until every member has settled, and delivers them
   * together with `reason` (`TaskRegistry.group`). Throws a `TaskError` atomically, changing
   * nothing, for an empty list, a duplicate, a node the session did not start or that has no work,
   * a service, work already in a group, or work whose result was already delivered.
   */
  group(params: { sessionId: SessionId; ids: NodeId[]; reason: string }): void;
};
