import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { NodeInspection } from '@sheavly/runtime/nodes/node-reader.types';
import { missingNodeError } from '../nodes-missing.helper.js';
import { closedNodePrompt, missingNodeMessage } from '../nodes.prompt.js';

const sessionId = sessionIdSchema.parse('s1');
const id = nodeIdSchema.parse('a1');

function inspectionClosedFor(reason: ReturnType<NodeInspection['closedReason']>): NodeInspection {
  return { list: () => [], subtree: () => [], get: () => undefined, closedReason: () => reason };
}

describe('the answer for an id with no node', () => {
  it('is the generic message when the host did not close it', () => {
    const error = missingNodeError({ nodes: inspectionClosedFor(undefined), sessionId, id });

    expect(error.reason).toBe('not_found');
    expect(error.message).toBe(missingNodeMessage(id));
  });

  it('is the closed sentence when the host closed it for the caller', () => {
    const error = missingNodeError({ nodes: inspectionClosedFor('node_cap'), sessionId, id });

    expect(error.reason).toBe('not_found');
    expect(error.message).toBe(closedNodePrompt({ id, reason: 'node_cap' }));
  });
});
