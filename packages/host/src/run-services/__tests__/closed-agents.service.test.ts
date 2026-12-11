import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { describe, expect, it } from 'vitest';
import { ClosedAgents } from '../closed-agents.service.js';
import { MAX_CLOSED_AGENTS } from '../idle-agents.constants.js';

const OWNER = sessionIdSchema.parse('owner');
const nodeAt = (index: number) => nodeIdSchema.parse(`n${index}`);

describe('the record of closed agents', () => {
  it('gives back the reason and the owners recorded for a node, and nothing for another', () => {
    const closed = new ClosedAgents();

    closed.record({ nodeId: nodeAt(1), reason: 'idle_time', ownerIds: [OWNER] });

    expect(closed.lookup(nodeAt(1))).toEqual({ reason: 'idle_time', ownerIds: [OWNER] });
    expect(closed.lookup(nodeAt(2))).toBeUndefined();
  });

  it('is empty when new, as a reopened conversation is', () => {
    expect(new ClosedAgents().lookup(nodeAt(1))).toBeUndefined();
  });

  it('keeps the newest 256: the 257th record drops the oldest and no other', () => {
    const closed = new ClosedAgents();

    for (let index = 0; index <= MAX_CLOSED_AGENTS; index++) {
      closed.record({ nodeId: nodeAt(index), reason: 'node_cap', ownerIds: [OWNER] });
    }

    expect(closed.lookup(nodeAt(0))).toBeUndefined();

    for (let index = 1; index <= MAX_CLOSED_AGENTS; index++) {
      expect(closed.lookup(nodeAt(index))).toBeDefined();
    }
  });

  it('makes a node recorded again the newest, so it outlives older ones at the bound', () => {
    const closed = new ClosedAgents();

    for (let index = 0; index < MAX_CLOSED_AGENTS; index++) {
      closed.record({ nodeId: nodeAt(index), reason: 'node_cap', ownerIds: [OWNER] });
    }

    closed.record({ nodeId: nodeAt(0), reason: 'owner_cap', ownerIds: [OWNER] });
    closed.record({ nodeId: nodeAt(MAX_CLOSED_AGENTS), reason: 'node_cap', ownerIds: [OWNER] });

    expect(closed.lookup(nodeAt(0))?.reason).toBe('owner_cap');
    expect(closed.lookup(nodeAt(1))).toBeUndefined();
  });
});
