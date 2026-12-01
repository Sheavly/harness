import type { NodeUsage } from '@sheavly/protocol/usage/usage.types';
import type { StatusInfo } from '../tui/tui.types.js';
import { NO_MODEL } from './follow.constants.js';
import type { FollowedAgent } from './follow.types.js';

/**
 * What the status line says of the followed node itself: where it is in its life (`working` while it
 * runs, `ready` while it is idle between prompts, `ended` for good), the model it runs on (an
 * agent that no model was recorded for has none) and the effort. The mode is `read-only`: the
 * follower can do nothing to the conversation.
 */
export function nodeStatusOf(node: FollowedAgent): StatusInfo {
  return {
    state: stateOf(node.state),
    model: node.modelId ?? NO_MODEL,
    ...(node.effort !== undefined && { modelEffort: node.effort }),
    mode: 'read-only',
    tasks: 0,
  };
}

/** The status line's state for a node's: `running` works, `idle` is ready, anything else ended. */
function stateOf(state: FollowedAgent['state']): StatusInfo['state'] {
  if (state === 'running') return 'working';

  return state === 'idle' ? 'ready' : 'ended';
}

/**
 * What the status line says of the node's usage: its figures as the backend counts them, and how
 * full its context is; neither while the node has no record yet.
 */
export function usageStatusOf(record: NodeUsage | undefined): Partial<StatusInfo> {
  if (record === undefined) return { context: undefined };

  return { usage: record, context: record.context };
}
