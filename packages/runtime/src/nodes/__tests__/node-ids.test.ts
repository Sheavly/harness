import { MAX_NODE_COUNTER } from '@sheavly/protocol/node/node.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { describe, expect, it } from 'vitest';
import { NodeIds } from '../node-ids.service.js';
import { NodeRegistry } from '../node-registry.service.js';

const KINDS = [
  ['an agent', 'agent', 'a'],
  ['a command', 'command', 'c'],
  ['a service', 'service', 's'],
  ['a kind an extension adds', 'notes.sync', 'x'],
] as const;

type Kind = (typeof KINDS)[number][1];

function refuses(act: () => unknown, reason: string): void {
  expect(act).toThrow(expect.objectContaining({ reason }));
}

/** Ends the node `id` as its kind ends, then releases it. */
function endAndRelease(registry: NodeRegistry, id: ReturnType<NodeRegistry['open']>['id']): void {
  if (registry.get(id)?.kind === 'agent') registry.endAgent({ id, outcome: 'completed' });
  else registry.endWork({ id, state: 'completed' });

  registry.release(id);
}

const open = (registry: NodeRegistry, kind: Kind) => registry.open({ kind, title: 'x' });

describe('the ids a node registry mints', () => {
  it('give each node the letter of its kind and the next number of one counter', () => {
    const registry = new NodeRegistry();

    expect(KINDS.map(([, kind]) => open(registry, kind).id)).toEqual(['a1', 'c2', 's3', 'x4']);
  });

  it.each(KINDS)('are never taken again once the node of %s is released', (_name, kind, letter) => {
    const registry = new NodeRegistry();
    const first = open(registry, kind);

    endAndRelease(registry, first.id);

    const second = open(registry, kind);

    expect(first.id).toBe(`${letter}1`);
    expect(second.id).toBe(`${letter}2`);
    expect(registry.get(first.id)).toBeUndefined();
  });

  it('read a released id as released, and an id never issued as not', () => {
    const registry = new NodeRegistry();
    const gone = open(registry, 'command');

    endAndRelease(registry, gone.id);

    expect(registry.isReleased(gone.id)).toBe(true);
    refuses(() => registry.channel(gone.id), 'node_released');
    expect(registry.isReleased(nodeIdSchema.parse('c2'))).toBe(false);
    refuses(() => registry.channel(nodeIdSchema.parse('c2')), 'unknown_node');
  });

  it('read the same number under another letter as released too: the letter is a reader’s aid', () => {
    const registry = new NodeRegistry();
    const gone = open(registry, 'agent');

    endAndRelease(registry, gone.id);

    expect(gone.id).toBe('a1');
    expect(registry.isReleased(nodeIdSchema.parse('c1'))).toBe(true);
  });

  it('refuse a start once no number is left, and take none for it', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(MAX_NODE_COUNTER - 1) });
    const last = open(registry, 'command');

    expect(last.id).toBe('c999999999999999');
    refuses(() => open(registry, 'command'), 'ids_exhausted');
    expect(registry.list()).toHaveLength(1);
  });

  it('read an id of the form a conversation stored before ids were short as never issued', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(50) });
    const stored = nodeIdSchema.parse('3f2b8c1e-5d4a-4e7b-9c0d-1a2b3c4d5e6f');

    expect(registry.isReleased(stored)).toBe(false);
    refuses(() => registry.channel(stored), 'unknown_node');
  });

  it('do not read an id as released while a live node has its number', () => {
    const registry = new NodeRegistry();
    const live = open(registry, 'agent');

    expect(live.id).toBe('a1');
    expect(registry.isReleased(nodeIdSchema.parse('c1'))).toBe(false);
  });

  it('take no number for a start that is refused', () => {
    const registry = new NodeRegistry();

    refuses(
      () => registry.open({ kind: 'command', parent: nodeIdSchema.parse('nobody'), title: 'x' }),
      'unknown_node',
    );
    refuses(
      () => registry.restore({ kind: 'command', title: 'x', startedAt: 1, state: 'idle' }),
      'inconsistent_node',
    );

    expect(open(registry, 'command').id).toBe('c1');
    expect(registry.isReleased(nodeIdSchema.parse('c2'))).toBe(false);
  });

  it('go to a node put back from a stored conversation as to any other', () => {
    const registry = new NodeRegistry();
    const back = registry.restore({
      kind: 'command',
      title: 'old',
      startedAt: 1,
      state: 'completed',
      endedAt: 2,
    });

    expect(back.id).toBe('c1');
    expect(open(registry, 'service').id).toBe('s2');
  });
});

describe('a registry that goes on after the ids an earlier life stored', () => {
  it('starts past the highest number that life used, whatever the letters were', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });

    expect(open(registry, 'command').id).toBe('c8');
    expect(open(registry, 'agent').id).toBe('a9');
  });

  it.each(['a3', 'c7', 'x1'])(
    'reads the stored id %s, which no live node has, as released',
    (id) => {
      const registry = new NodeRegistry({ ids: new NodeIds(7) });

      expect(registry.isReleased(nodeIdSchema.parse(id))).toBe(true);
      refuses(() => registry.channel(nodeIdSchema.parse(id)), 'node_released');
    },
  );

  it('reads an id past the highest stored number as one that was never issued', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });

    expect(registry.isReleased(nodeIdSchema.parse('c8'))).toBe(false);
  });

  it.each([-1, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60])(
    'refuses to start from %s, which would mint an id that cannot be read back',
    (start) => {
      refuses(() => new NodeIds(start), 'invalid_counter');
    },
  );

  it('starts from 0 or any whole number', () => {
    expect(new NodeIds(0).next('agent')).toBe('a1');
    expect(new NodeIds(41).next('agent')).toBe('a42');
  });
});

describe('a node put back under the id it had', () => {
  const stored = (id: string) => ({
    kind: 'agent' as const,
    id: nodeIdSchema.parse(id),
    title: 'back',
    startedAt: 1,
    state: 'idle' as const,
    lastOutcome: 'completed' as const,
  });

  it('keeps that id, takes no number and is live, so it is not read as released', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });
    const back = registry.restore(stored('a3'));

    expect(back.id).toBe('a3');
    expect(registry.get(back.id)).toMatchObject({ state: 'idle', title: 'back' });
    expect(registry.isReleased(back.id)).toBe(false);
    expect(open(registry, 'agent').id).toBe('a8');
  });

  it('writes the opening of its channel as it does for any restored node', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });
    const { id } = registry.restore(stored('a3'));

    expect(registry.channel(id).read(0)).toMatchObject([{ type: 'opened', node: { id } }]);
    expect(registry.tree.read(0)).toMatchObject([{ type: 'opened', node: { id } }]);
  });

  it('refuses an id its counter has not issued, which a node of this life could be given', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });

    refuses(() => registry.restore(stored('a8')), 'invalid_node_id');
    refuses(
      () => registry.restore(stored('3f2b8c1e-5d4a-4e7b-9c0d-1a2b3c4d5e6f')),
      'invalid_node_id',
    );
    expect(registry.list()).toEqual([]);
  });

  it('refuses an id a live node already has', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });

    registry.restore(stored('a3'));
    refuses(() => registry.restore(stored('a3')), 'duplicate_node');
    expect(registry.list()).toHaveLength(1);
  });

  it('refuses an id without the letter of an agent, though the counter issued its number', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });

    refuses(() => registry.restore(stored('x3')), 'invalid_node_id');
    refuses(() => registry.restore(stored('c3')), 'invalid_node_id');
    expect(registry.list()).toEqual([]);
  });

  it('refuses an id whose number a live node has under another letter', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(0) });

    open(registry, 'agent');
    open(registry, 'agent');
    open(registry, 'command');

    // `c3` is live: the number is the node's identity, so an agent `a3` is the same node's id.
    refuses(() => registry.restore(stored('a3')), 'duplicate_node');
    expect(registry.list()).toHaveLength(3);
  });

  it('is told by restoredIds, and a node that was opened or restored without an id is not', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });
    const opened = open(registry, 'agent');

    registry.restore(stored('a3'));
    registry.restore({ ...stored('a3'), id: undefined, title: 'new id' });

    expect([...registry.restoredIds()]).toEqual(['a3']);
    expect(registry.restoredIds().has(opened.id)).toBe(false);
  });

  it('is refused like any restored node when its pieces contradict each other', () => {
    const registry = new NodeRegistry({ ids: new NodeIds(7) });

    refuses(() => registry.restore({ ...stored('a3'), state: 'completed' }), 'inconsistent_node');
    expect(registry.get(nodeIdSchema.parse('a3'))).toBeUndefined();
  });
});
