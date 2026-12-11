import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import type { CLOSED_NODE_REASONS } from './nodes.constants.js';
import type { NodeKind, NodeRecord, NodeState } from './nodes.types.js';

/** Why a host closed a sub-agent without being asked. */
export type ClosedNodeReason = (typeof CLOSED_NODE_REASONS)[number];

/**
 * What a host remembers of a node it closed: the reason, and the sessions that may ask about it
 * (the owner and its ancestors when it was closed). Nothing for a node it did not close.
 */
export type ClosedNodeLookup = (
  id: NodeId,
) => { reason: ClosedNodeReason; ownerIds: readonly SessionId[] } | undefined;

/**
 * What narrows a listing of the nodes under a caller. Every field left out narrows nothing:
 * `depth` is how far below the caller to look (1 is the nodes it started itself), `since` is a time
 * in epoch milliseconds that a node must have been active at or after (`NodeSummary.activeAt`).
 */
export type NodeFilter = {
  kind?: NodeKind | undefined;
  state?: NodeState | undefined;
  since?: number | undefined;
  depth?: number | undefined;
};

/** A node as the caller below it reads it: a copy of its record, how far below the caller it is, and when it last did anything. */
export type NodeSummary = {
  node: NodeRecord;
  /** 0 for the caller's own node, 1 for a node it started, and so on. */
  depth: number;
  /** When its channel last changed, in epoch milliseconds: its start when nothing else happened. */
  activeAt: number;
};

/** A summary with what the registries keep of the node's work: the task that runs it and its whole report. */
export type NodeDetail = NodeSummary & {
  /** Only a command, a service, an extension's work or a sub-agent has one. */
  task?: TaskInfo;
  /** The whole report of a settled task, unbounded: the caller bounds what it shows. */
  report?: string;
};

/**
 * What an agent reads of the nodes under it, for the `node:read` grant: its own node and everything
 * below it, at any depth, as `list` (filtered, without its own node), `subtree` (with it, at depth
 * 0) and `get` (one node with its task). Every call is about the session it names: a node of
 * another branch, a released one and one that never was read alike, as nothing. Nothing here
 * writes, and no registry is exposed. `closedReason` says why a host closed a node that is gone
 * from the registry, only to the session that owned it and to its ancestors at that time.
 */
export type NodeInspection = {
  closedReason(params: { sessionId: SessionId; id: NodeId }): ClosedNodeReason | undefined;
  list(params: { sessionId: SessionId; filter?: NodeFilter | undefined }): NodeSummary[];
  subtree(sessionId: SessionId): NodeSummary[];
  get(params: { sessionId: SessionId; id: NodeId }): NodeDetail | undefined;
};
