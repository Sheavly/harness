import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import type { ChatItem } from '../transcript/transcript.types.js';
import type { ParentIndex } from '../transcript/transcript.types.js';
import { chainFrom, isAgent, parentIndexOf } from '../transcript/transcript.utils.js';
import { FollowNodeError } from '../errors/follow.errors.js';
import type { FollowedAgent } from './follow.types.js';

/** The sub-agent `node` as `tree` has it now, or none when the tree has no such sub-agent. */
export function subAgentIn(params: { tree: TreeView; node: NodeId }): FollowedAgent | undefined {
  const found = params.tree.nodes.find(({ id }) => id === params.node);

  if (!found || !isAgent(found) || found.parent === undefined) return undefined;

  return { ...found, parent: found.parent };
}

/**
 * The sub-agent `node` in `tree`: an agent with a parent. Throws `FollowNodeError` for a node the
 * tree does not have, for the main agent (the chat shows it) and for a node of any other kind (a
 * command, a service, an extension's), each saying which it was.
 */
export function followedAgentOf(params: { tree: TreeView; node: NodeId }): FollowedAgent {
  const { tree, node } = params;
  const followed = subAgentIn({ tree, node });

  if (followed) return followed;

  const found = tree.nodes.find(({ id }) => id === node);

  if (!found) throw new FollowNodeError({ node, problem: { reason: 'unknown' } });

  if (!isAgent(found)) {
    throw new FollowNodeError({ node, problem: { reason: 'not_agent', kind: found.kind } });
  }

  throw new FollowNodeError({ node, problem: { reason: 'main' } });
}

/**
 * What the followed sub-agent's view shows of an item the tree told, in `tree` as it stands: only
 * the card of a sub-agent below it, at the depth it has when the followed agent is the one at the
 * top (its children are at depth 2, as the main agent's are in the chat), so a card of a nested
 * sub-agent is placed where the followed run calls the tool. A card of the followed agent itself, of a
 * sibling, of an unrelated agent or of one above it, and every other item the tree tells, is none.
 */
export function followedItemOf(params: {
  item: ChatItem;
  tree: TreeView;
  followed: NodeId;
  /** `parentIndexOf(tree)`, built once for the tree state when many items are placed in it. */
  parents?: ParentIndex;
}): ChatItem | undefined {
  const { item, tree, followed, parents = parentIndexOf(tree) } = params;

  if (item.type !== 'agent') return undefined;

  // From the card's parent: the node of a card that ended may be gone from the tree already.
  const above = chainFrom({ parent: item.agent.parent, tree, parents }).indexOf(followed);

  // The followed agent's own card, a sibling's, an unrelated one's and one above it are not below.
  if (above < 0) return undefined;

  return {
    ...item,
    agent: {
      ...item.agent,
      // The followed agent counts as the top: its child sits at 2, its grandchild at 3.
      depth: above + 2,
      root: followed,
    },
  };
}
