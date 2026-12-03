import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { FailureProblem, PreChannelPlan } from './pre-channel.types.js';

/**
 * What the plan must be for a set to be built from it: every node's id is its own, each node's
 * parent is a node that comes before it (so a parent's channel is read before its children's, which
 * the store does in the order of the set), and each node has the lane its place gives it. The
 * problem to report, or none when the plan holds together.
 */
export function brokenPlanOf(plan: PreChannelPlan): FailureProblem | undefined {
  const seen = new Set<NodeId>();

  for (const [index, node] of plan.nodes.entries()) {
    const parentKnown = node.parent === undefined || seen.has(node.parent);

    if (seen.has(node.id) || !parentKnown || node.lane !== index + 1) return 'channel_mismatch';

    seen.add(node.id);
  }

  return plan.lanes === plan.nodes.length + 1 ? undefined : 'channel_mismatch';
}
