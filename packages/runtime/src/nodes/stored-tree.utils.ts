import type { TreeChannelEntry, TreeView } from '@sheavly/protocol/tree/tree.types';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import type { AgentNodeView, StoredTree } from './nodes.types.js';

/** The stored tree before any entry: no node, no release. */
export function emptyStoredTree(): StoredTree {
  return { tree: emptyTree(), released: [], agents: new Map() };
}

/**
 * The stored tree after `entry`: the tree (`applyTreeEntry`, which keeps at most `MAX_TREE_NODES`
 * nodes), and beside it what that bound must not take from a reopen. Every agent node is kept as its
 * newest entry leaves it, in the order the nodes first appeared, and every release is kept as it was
 * written. Both are one small record each, per session and not per entry, and a command's or a
 * service's nodes are not kept, so the thousands of them a long conversation opens cost nothing here.
 * The map and the list of `view` are added to in place and the returned view holds the same ones, so
 * folding a channel is linear in its entries: a copy per entry would be quadratic on the largest
 * conversations. Only a reopen's read folds, and it owns the view it starts from.
 */
export function foldStoredTree(params: { view: StoredTree; entry: TreeChannelEntry }): StoredTree {
  const { view, entry } = params;
  const tree = applyTreeEntry({ tree: view.tree, entry });

  if (entry.type === 'session_released') {
    view.released.push({
      id: entry.sessionId,
      parentId: entry.parentSessionId,
      startedAt: entry.startedAt,
    });

    return { ...view, tree };
  }

  if (
    (entry.type === 'node_opened' ||
      entry.type === 'node_updated' ||
      entry.type === 'node_closed') &&
    isAgentNode(entry.node)
  ) {
    // `set` on an id the map holds keeps its place, so the order is the order of first appearance.
    view.agents.set(entry.node.id, entry.node);

    return { ...view, tree };
  }

  return { ...view, tree };
}

const isAgentNode = (node: TreeView['nodes'][number]): node is AgentNodeView =>
  node.kind === 'agent';
