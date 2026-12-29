import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import type { AuthoredComponent } from '@sheavly/ui/authoring/authoring.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { nodeSection } from './node-section.utils.js';
import { MAX_SHOWN_NODE_DEPTH, MAX_SHOWN_NODES, VIEW_KEYS } from './presenters.constants.js';
import type { PresentedView, TaskTreeNode } from './presenters.types.js';
import { presentedView, presentSafely } from './presented-view.utils.js';

/** The nodes by their parent, in the order the tree holds them; a node whose parent is not in the tree is a root. */
function childrenByParent(nodes: readonly TaskTreeNode[]): Map<NodeId | undefined, TaskTreeNode[]> {
  const known = new Set(nodes.map(({ id }) => id));
  const byParent = new Map<NodeId | undefined, TaskTreeNode[]>();

  for (const node of nodes) {
    const parent = node.parent !== undefined && known.has(node.parent) ? node.parent : undefined;

    const siblings = byParent.get(parent);

    // Pushing keeps this linear: a tree of 100,000 siblings is one array, not 100,000 copies.
    if (siblings === undefined) byParent.set(parent, [node]);
    else siblings.push(node);
  }

  return byParent;
}

/**
 * The nodes to draw, in document order: depth first, each once (a tree read from the wire is
 * trusted to be one, but a cycle must still end), at most `MAX_SHOWN_NODES` and
 * `MAX_SHOWN_NODE_DEPTH` deep. The position of a node here is what its component ids are made from.
 */
function nodesToDraw(byParent: ReadonlyMap<NodeId | undefined, TaskTreeNode[]>): TaskTreeNode[] {
  const drawn: TaskTreeNode[] = [];
  const seen = new Set<NodeId>();
  const pending = (byParent.get(undefined) ?? []).map((node) => ({ node, depth: 1 })).reverse();

  while (pending.length > 0 && drawn.length < MAX_SHOWN_NODES) {
    const next = pending.pop();

    if (next === undefined || seen.has(next.node.id)) continue;

    seen.add(next.node.id);
    drawn.push(next.node);

    if (next.depth >= MAX_SHOWN_NODE_DEPTH) continue;

    // Last to first, so the first child is the next popped; one push each, as a spread of
    // 100,000 siblings is more arguments than a call takes.
    const below = byParent.get(next.node.id) ?? [];

    for (let index = below.length - 1; index >= 0; index -= 1) {
      const node = below[index];

      if (node !== undefined) pending.push({ node, depth: next.depth + 1 });
    }
  }

  return drawn;
}

/** The section of `node` with the sections of those of its children that are drawn. */
function sectionTree(params: {
  node: TaskTreeNode;
  byParent: ReadonlyMap<NodeId | undefined, TaskTreeNode[]>;
  positions: ReadonlyMap<NodeId, number>;
}): AuthoredComponent {
  const { node, byParent, positions } = params;
  const children = (byParent.get(node.id) ?? [])
    .filter(({ id }) => positions.has(id))
    .map((child) => sectionTree({ node: child, byParent, positions }));

  return nodeSection({ node, position: positions.get(node.id) ?? 0, children });
}

/**
 * The tree channel's nodes as nested sections, one for each node: its title, kind, state and
 * status, a cancel button while it runs and a message form for an agent that runs or waits
 * (`cancel-node`, `message-node`). Core components only. A tree larger than the view holds is
 * drawn to its bounds and says how many nodes are not shown. Pure; never throws: a tree that is
 * not what it claims to be (nodes missing, a node with no title) is a view that says it could not
 * be shown.
 */
export function presentNodeTree(tree: Pick<TreeView, 'nodes'>): PresentedView {
  return presentSafely({
    kind: VIEW_KEYS.nodeTree,
    surface: 'panel',
    title: 'Tasks',
    present: () => nodeTreeView(tree),
  });
}

/** The tree itself, which throws on one that is not a tree: `presentNodeTree` guards it. */
function nodeTreeView(tree: Pick<TreeView, 'nodes'>): PresentedView {
  const byParent = childrenByParent(tree.nodes);
  const drawn = nodesToDraw(byParent);
  const positions = new Map(drawn.map((node, position) => [node.id, position]));
  const roots = (byParent.get(undefined) ?? []).filter(({ id }) => positions.has(id));
  const left = tree.nodes.length - drawn.length;

  return presentedView({
    key: VIEW_KEYS.nodeTree,
    surface: 'panel',
    title: 'Tasks',
    build: () =>
      ui.stack(
        tree.nodes.length === 0 && ui.text({ content: 'No tasks yet.', tone: 'muted' }),
        ...roots.map((node) => sectionTree({ node, byParent, positions })),
        left > 0 &&
          ui.text({ content: `${String(left)} more nodes are not shown.`, tone: 'muted' }),
      ),
  });
}
