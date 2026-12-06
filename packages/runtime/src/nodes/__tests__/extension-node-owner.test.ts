import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { NodeRegistry } from '../node-registry.service.js';

useFixedClock();

describe('which extension owns a node', () => {
  it('is the extension whose namespace the node’s kind is in, and no other', () => {
    const nodes = new NodeRegistry();
    const root = nodes.open({ kind: 'agent', title: 'Main' });
    const own = nodes.open({ kind: 'notes.sync', title: 'Sync', parent: root.id });

    expect(nodes.ownsNode({ extension: 'notes', id: own.id })).toBe(true);
    expect(nodes.ownsNode({ extension: 'other', id: own.id })).toBe(false);
    expect(nodes.ownsNode({ extension: 'note', id: own.id })).toBe(false);
  });

  it('is nobody’s for a built-in node or one that does not exist: the answer reveals nothing', () => {
    const nodes = new NodeRegistry();
    const root = nodes.open({ kind: 'agent', title: 'Main' });

    expect(nodes.ownsNode({ extension: 'agent', id: root.id })).toBe(false);
    expect(nodes.ownsNode({ extension: 'notes', id: root.id })).toBe(false);
    expect(nodes.ownsNode({ extension: 'notes', id: nodeIdSchema.parse('n-missing') })).toBe(false);
  });
});
