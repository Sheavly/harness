import { MAX_NODE_TITLE_CHARS, SINGLE_LINE_PATTERN } from '@sheavly/protocol/node/node.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { describe, expect, it } from 'vitest';
import { NodeError } from '../../errors/nodes.errors.js';
import { NodeRegistry } from '../node-registry.service.js';

function agent() {
  const registry = new NodeRegistry();
  const node = registry.open({ kind: 'agent', title: 'Conversation' });

  return { registry, id: node.id };
}

function updatesOnTree(registry: NodeRegistry): number {
  return registry.tree.read(0).filter((entry) => entry.type === 'updated').length;
}

describe('a node’s title', () => {
  it('changes, and is announced on the tree and on the node’s own channel', () => {
    const { registry, id } = agent();

    expect(registry.setTitle({ id, title: 'Fix the login bug' })).toBe(true);
    expect(registry.get(id)?.title).toBe('Fix the login bug');
    expect(updatesOnTree(registry)).toBe(1);
    expect(
      registry
        .channel(id)
        .read(0)
        .map((entry) => entry.type),
    ).toEqual(['opened', 'updated']);
  });

  it('is made one line and capped, as a title is when a node opens', () => {
    const { registry, id } = agent();

    registry.setTitle({ id, title: `first\n\u001b[31msecond\u001b[0m ${'x'.repeat(500)}` });

    const title = registry.get(id)?.title ?? '';

    expect(SINGLE_LINE_PATTERN.test(title)).toBe(true);
    expect(Array.from(title).length).toBeLessThanOrEqual(MAX_NODE_TITLE_CHARS);
    expect(title.startsWith('first')).toBe(true);
  });

  it('is not announced when it is the title the node already has', () => {
    const { registry, id } = agent();

    registry.setTitle({ id, title: 'Same' });

    expect(registry.setTitle({ id, title: 'Same' })).toBe(false);
    expect(updatesOnTree(registry)).toBe(1);
  });

  it('keeps the old title when nothing is left of the new one', () => {
    const { registry, id } = agent();

    expect(registry.setTitle({ id, title: ' \n\t ' })).toBe(false);
    expect(registry.get(id)?.title).toBe('Conversation');
    expect(updatesOnTree(registry)).toBe(0);
  });

  it('is ignored once the node ended, which takes no more changes', () => {
    const { registry, id } = agent();

    registry.endAgent({ id, outcome: 'completed' });

    expect(registry.setTitle({ id, title: 'Late' })).toBe(false);
    expect(registry.get(id)?.title).toBe('Conversation');
  });

  it('refuses a node nobody has with the registry’s typed error', () => {
    const { registry } = agent();

    expect(() => registry.setTitle({ id: nodeIdSchema.parse('nobody'), title: 'x' })).toThrow(
      NodeError,
    );
    expect(() => registry.setTitle({ id: nodeIdSchema.parse('nobody'), title: 'x' })).toThrow(
      expect.objectContaining({ reason: 'unknown_node' }),
    );
  });
});
