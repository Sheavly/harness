import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { NodeInspection } from '@sheavly/runtime/nodes/node-reader.types';
import { closedNodePrompt, missingNodeMessage } from './nodes.prompt.js';

/**
 * The `not_found` error for an id the caller has no node for. When the host closed that sub-agent
 * for the caller (or one of its ancestors) it says so and why, and otherwise it is the generic
 * answer that tells nothing about the id.
 */
export function missingNodeError(params: {
  nodes: NodeInspection;
  sessionId: SessionId;
  id: NodeId;
}): ToolCallError {
  const { nodes, sessionId, id } = params;
  const reason = nodes.closedReason({ sessionId, id });

  return new ToolCallError({
    reason: 'not_found',
    message: reason === undefined ? missingNodeMessage(id) : closedNodePrompt({ id, reason }),
  });
}
