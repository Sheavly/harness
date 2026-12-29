import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { presentApproval } from '@sheavly/ui-runtime/presenters/present-approval.utils';
import { VIEW_KEYS } from '@sheavly/ui-runtime/presenters/presenters.constants';
import { presentNodeTree } from '@sheavly/ui-runtime/presenters/present-node-tree.utils';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import type { ViewSink } from './conversation.types.js';

/**
 * What the conversation's tree says to draw: one approval panel for each request that waits (and
 * none after it is answered, by this page or another), the task tree once a node besides the main
 * agent exists, which tool call started which node, and whether a main agent runs. The tree is
 * the same object until an entry changes it, so an unchanged tree costs nothing.
 */
export class TreeViews {
  readonly #sink: ViewSink;
  readonly #shownApprovals = new Map<string, string>();
  #tree: TreeView = emptyTree();
  #nodesShown = false;
  #nodeByCall: ReadonlyMap<string, NodeId> = new Map();

  constructor(sink: ViewSink) {
    this.#sink = sink;
  }

  /** The node each tool call (by its call id) started, as of the last tree. */
  get nodeByCall(): ReadonlyMap<string, NodeId> {
    return this.#nodeByCall;
  }

  /** Whether a main agent (a node with no parent) runs a prompt now. */
  get busy(): boolean {
    return this.#tree.nodes.some(
      (node) => node.kind === 'agent' && node.parent === undefined && node.state === 'running',
    );
  }

  /** Whether `tree` is not the one already drawn. */
  isNew(tree: TreeView): boolean {
    return tree !== this.#tree;
  }

  /** Draws `tree`: the approvals and nodes it holds, and takes away what it no longer does. */
  show(params: { tree: TreeView; order: number; at: number }): void {
    const { tree, order, at } = params;

    this.#tree = tree;
    this.#nodeByCall = new Map(
      tree.nodes.flatMap((node) =>
        node.spawnedBy === undefined ? [] : [[node.spawnedBy, node.id]],
      ),
    );
    this.#showApprovals({ tree, order, at });
    this.#showNodes({ tree, order, at });
  }

  #showApprovals(params: { tree: TreeView; order: number; at: number }): void {
    const { tree, order, at } = params;
    const waiting = new Set<string>();

    for (const { request } of tree.approvals) {
      waiting.add(request.id);

      if (this.#shownApprovals.has(request.id)) continue;

      const view = presentApproval(request);

      this.#shownApprovals.set(request.id, view.key);
      this.#sink.place({ view, order, at });
    }

    for (const [id, key] of this.#shownApprovals) {
      if (waiting.has(id)) continue;

      this.#shownApprovals.delete(id);
      this.#sink.withdraw({ key, at });
    }
  }

  #showNodes(params: { tree: TreeView; order: number; at: number }): void {
    const { tree, order, at } = params;

    if (tree.nodes.length <= 1) {
      if (this.#nodesShown) this.#sink.withdraw({ key: VIEW_KEYS.nodeTree, at });

      this.#nodesShown = false;

      return;
    }

    this.#nodesShown = true;
    this.#sink.place({ view: presentNodeTree(tree), order, at });
  }
}
