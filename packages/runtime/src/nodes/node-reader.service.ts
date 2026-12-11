import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { SessionRegistry } from '../sessions/sessions.service.js';
import type { TaskRegistry } from '../tasks/tasks.service.js';
import type { NodeRegistry } from './node-registry.service.js';
import type {
  ClosedNodeLookup,
  ClosedNodeReason,
  NodeDetail,
  NodeFilter,
  NodeInspection,
  NodeSummary,
} from './node-reader.types.js';
import type { NodeRecord } from './nodes.types.js';
import { isOpenState } from './nodes.utils.js';

/** Running nodes come first, then idle ones, then the ones that ended. */
function rankOf(node: NodeRecord): number {
  if (node.state === 'running') return 0;

  return isOpenState(node.state) ? 1 : 2;
}

/**
 * What a session reads of the nodes below it: the node it is and everything under it, at any depth,
 * and nothing else. A node of another branch, one that was released and one that never was read
 * alike (nothing), so an id reveals nothing about a node the caller has no part in. It writes
 * nothing and never hands out a registry: every answer is a copy.
 */
export class NodeReader implements NodeInspection {
  readonly #nodes: NodeRegistry;
  readonly #sessions: Pick<SessionRegistry, 'nodeIdOf'>;
  readonly #tasks: Pick<TaskRegistry, 'taskIdOf' | 'get' | 'report'>;

  readonly #closed: ClosedNodeLookup | undefined;

  constructor(params: {
    nodes: NodeRegistry;
    sessions: Pick<SessionRegistry, 'nodeIdOf'>;
    tasks: Pick<TaskRegistry, 'taskIdOf' | 'get' | 'report'>;
    closed?: ClosedNodeLookup;
  }) {
    this.#nodes = params.nodes;
    this.#sessions = params.sessions;
    this.#tasks = params.tasks;
    this.#closed = params.closed;
  }

  /**
   * Why a host closed the node `id`, for the session that owned it or one of its ancestors then.
   * Nothing for a node still in the registry, for any other session and without a host record.
   */
  closedReason(params: { sessionId: SessionId; id: NodeId }): ClosedNodeReason | undefined {
    if (this.#nodes.get(params.id)) return undefined;

    const closed = this.#closed?.(params.id);

    return closed?.ownerIds.includes(params.sessionId) ? closed.reason : undefined;
  }

  /**
   * The nodes below `sessionId`'s node that `filter` lets through, as a tree read top down: a
   * node's children follow it, running ones first and then the most recently active. The session's
   * own node is not in it. Nothing for a session that is gone.
   */
  list(params: { sessionId: SessionId; filter?: NodeFilter | undefined }): NodeSummary[] {
    const { filter } = params;

    return this.subtree(params.sessionId)
      .slice(1)
      .filter((each) => admits({ filter, each }));
  }

  /** The session's own node, at depth 0, and every node below it, unfiltered, in `list`'s order. */
  subtree(sessionId: SessionId): NodeSummary[] {
    const root = this.#rootOf(sessionId);

    return root === undefined ? [] : this.#ordered(root);
  }

  /** One node of the session's subtree with its task, or nothing for any other id. */
  get(params: { sessionId: SessionId; id: NodeId }): NodeDetail | undefined {
    const root = this.#rootOf(params.sessionId);
    const node = root === undefined ? undefined : this.#nodes.get(params.id);
    const depth = node && root !== undefined ? this.#depthBelow({ node, root }) : undefined;

    if (!node || depth === undefined) return undefined;

    const taskId = this.#tasks.taskIdOf(node.id);
    const task = taskId === undefined ? undefined : this.#tasks.get(taskId);
    const report = taskId === undefined ? undefined : this.#tasks.report(taskId);

    return {
      node,
      depth,
      activeAt: this.#activeAt(node),
      ...(task && { task }),
      ...(report !== undefined && { report }),
    };
  }

  /**
   * How far below `root` a node is, 0 for `root` itself: by walking up from the node, so one node
   * costs its depth and not the size of the subtree. Nothing when it is not under `root`, and a
   * chain broken by a released parent reads as not under it.
   */
  #depthBelow(params: { node: NodeRecord; root: NodeId }): number | undefined {
    let depth = 0;

    for (
      let at: NodeRecord | undefined = params.node;
      at;
      at = at.parent === undefined ? undefined : this.#nodes.get(at.parent)
    ) {
      if (at.id === params.root) return depth;

      depth++;
    }

    return undefined;
  }

  #rootOf(sessionId: SessionId): NodeId | undefined {
    const id = this.#sessions.nodeIdOf(sessionId);

    return id !== undefined && this.#nodes.get(id) ? id : undefined;
  }

  /** The tree under `root`, `root` first, each node's children following it in the order they read. */
  #ordered(root: NodeId): NodeSummary[] {
    // The registry lists `root` first, and a parent before every node it started.
    const [top, ...below] = this.#nodes
      .subtree(root)
      .map((node) => ({ node, depth: 0, activeAt: this.#activeAt(node) }));
    const children = new Map<NodeId | undefined, NodeSummary[]>();

    for (const summary of below) {
      const siblings = children.get(summary.node.parent);

      if (siblings) siblings.push(summary);
      else children.set(summary.node.parent, [summary]);
    }

    const found: NodeSummary[] = [];

    this.#walk({ at: top, depth: 0, children, found });

    return found;
  }

  #walk(params: {
    at: NodeSummary | undefined;
    depth: number;
    children: Map<NodeId | undefined, NodeSummary[]>;
    found: NodeSummary[];
  }): void {
    const { at, depth, children, found } = params;

    if (!at) return;

    found.push({ ...at, depth });

    const below = [...(children.get(at.node.id) ?? [])].sort(
      (a, b) => rankOf(a.node) - rankOf(b.node) || b.activeAt - a.activeAt,
    );

    for (const child of below) this.#walk({ at: child, depth: depth + 1, children, found });
  }

  /** When the node's channel last changed: its last entry, else its end, else its start. */
  #activeAt(node: NodeRecord): number {
    const channel = this.#nodes.channel(node.id);
    const last = channel.next > 0 ? channel.read(channel.next - 1)[0] : undefined;

    return last?.at ?? node.endedAt ?? node.startedAt;
  }
}

/** Whether a summary passes every part of the filter that was given. */
function admits(params: { filter: NodeFilter | undefined; each: NodeSummary }): boolean {
  const { filter, each } = params;

  if (!filter) return true;

  return (
    (filter.kind === undefined || each.node.kind === filter.kind) &&
    (filter.state === undefined || each.node.state === filter.state) &&
    (filter.since === undefined || each.activeAt >= filter.since) &&
    (filter.depth === undefined || each.depth <= filter.depth)
  );
}
