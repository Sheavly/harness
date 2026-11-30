import { describe, expect, it } from 'vitest';
import { MAX_NODE_ENTRIES, MAX_NODE_ENTRY_BYTES } from '@sheavly/protocol/node/node.constants';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import type { NodeError } from '../../errors/nodes.errors.js';
import { refusalOf } from '../../testing/node-refusal.fake.js';
import { NodeRegistry } from '../node-registry.service.js';
import {
  MAX_EXTENSION_ENTRIES_TOTAL,
  MAX_EXTENSION_ENTRY_BYTES_TOTAL,
  MAX_TREE_ENTRY_CHARS,
} from '../nodes.constants.js';
import { extensionNodeEntry } from '../tree-channel-entries.utils.js';

useFixedClock();

const entryOf = (data: string, type = 'notes.progress') => ({
  type,
  version: 1,
  data,
  text: 'progress',
});

/** A registry with a root agent, from which `start` opens a node of `<extension>.sync`. */
function world() {
  const nodes = new NodeRegistry();
  const root = nodes.open({ kind: 'agent', title: 'Main' });
  const start = (extension = 'notes') =>
    nodes.open({ kind: `${extension}.sync`, title: 'Sync', parent: root.id });
  /** Ends the node and releases it, as the turn boundary does with finished work. */
  const finish = (id: ReturnType<typeof start>['id']) => {
    nodes.endWork({ id, state: 'completed' });
    nodes.release(id);
  };

  return { nodes, start, finish };
}

/**
 * Fills node after node of `notes` to its own quota with `write` and releases it, until the
 * extension has used its whole entry total: no node ever holds more than its own quota.
 */
function useUpEntryTotal(params: {
  world: ReturnType<typeof world>;
  write: (id: NodeId, index: number) => void;
}) {
  const { world: held, write } = params;

  for (let each = 0; each < MAX_EXTENSION_ENTRIES_TOTAL / MAX_NODE_ENTRIES; each++) {
    const { id } = held.start();

    for (let index = 0; index < MAX_NODE_ENTRIES; index++) write(id, index);

    held.finish(id);
  }
}

describe('what an extension may write in one conversation over its life', () => {
  it('stops at its entry total even when each node is ended and released after its own quota', () => {
    const held = world();
    const { nodes, start } = held;

    useUpEntryTotal({
      world: held,
      write: (id) => nodes.emitEntry({ extension: 'notes', id, entry: entryOf('x') }),
    });

    const next = start();
    const refusal = refusalOf(() =>
      nodes.emitEntry({ extension: 'notes', id: next.id, entry: entryOf('x') }),
    );

    expect(refusal?.reason).toBe('entry_quota');
    expect(refusal?.message).toContain('extension');
    expect(refusal?.message).toContain(String(MAX_EXTENSION_ENTRIES_TOTAL));
    expect(
      refusalOf(() => nodes.setExtensionFields({ id: next.id, fields: { status: 'late' } }))
        ?.reason,
    ).toBe('entry_quota');
    expect(nodes.get(next.id)?.status).toBeUndefined();
  });

  it('keeps each extension’s budget apart', () => {
    const held = world();
    const { nodes, start } = held;

    useUpEntryTotal({
      world: held,
      write: (id) => nodes.emitEntry({ extension: 'notes', id, entry: entryOf('y') }),
    });

    const theirs = start('other');

    expect(
      refusalOf(() =>
        nodes.emitEntry({
          extension: 'other',
          id: theirs.id,
          entry: entryOf('x', 'other.progress'),
        }),
      ),
    ).toBeUndefined();
  });

  it('stops at its byte total, counts nothing for the entry it refused, and takes a smaller one', () => {
    const { nodes, start, finish } = world();
    const big = entryOf('x'.repeat(400_000));
    let taken = 0;
    let refusal: NodeError | undefined;

    while (refusal === undefined) {
      const { id } = start();

      // Two entries fit a node's own bytes; the third is refused by the node, never by the extension.
      for (let index = 0; index < 2 && refusal === undefined; index++) {
        refusal = refusalOf(() => nodes.emitEntry({ extension: 'notes', id, entry: big }));
        if (refusal === undefined) taken++;
      }

      if (refusal === undefined) finish(id);
    }

    expect(refusal.reason).toBe('entry_quota');
    expect(refusal.message).toContain(String(MAX_EXTENSION_ENTRY_BYTES_TOTAL));
    expect(refusal.message).toContain('extension');
    expect(taken * 400_000).toBeLessThanOrEqual(MAX_EXTENSION_ENTRY_BYTES_TOTAL);
    expect((taken + 1) * 400_000).toBeGreaterThan(MAX_EXTENSION_ENTRY_BYTES_TOTAL - 400_000);

    const fresh = start();

    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: fresh.id, entry: entryOf('s') })),
    ).toBeUndefined();
  });
});

describe('what a change to an extension’s node costs', () => {
  it('counts each change that alters something as one entry, and a call that alters nothing as free', () => {
    const { nodes, start } = world();
    const { id } = start();

    for (let index = 0; index < MAX_NODE_ENTRIES; index++) {
      nodes.setExtensionFields({ id, fields: { text: index % 2 === 0 ? 'a' : 'b' } });
    }

    // Unchanged: the last text was 'b' (index 999), so setting it again is free.
    expect(nodes.setExtensionFields({ id, fields: { text: 'b' } })).toBe(false);

    const tree = nodes.tree.next;
    const refusal = refusalOf(() => nodes.setExtensionFields({ id, fields: { text: 'c' } }));

    expect(refusal?.reason).toBe('entry_quota');
    expect(refusal?.message).toContain(`Node ${id}`);
    expect(refusal?.message).toContain(String(MAX_NODE_ENTRIES));
    expect(nodes.get(id)?.body?.text).toBe('b');
    expect(nodes.tree.next).toBe(tree);
  });

  it('counts the bytes of the fields it alters against the node, and sets nothing when refused', () => {
    const { nodes, start } = world();
    const { id } = start();
    const size = 16_000;
    let changes = 0;

    while (
      refusalOf(() =>
        nodes.setExtensionFields({
          id,
          fields: { data: { blob: (changes % 2 === 0 ? 'a' : 'b').repeat(size) } },
        }),
      ) === undefined
    ) {
      changes++;
    }

    const refusal = refusalOf(() =>
      nodes.setExtensionFields({
        id,
        fields: { title: 'Renamed', data: { blob: 'z'.repeat(size) } },
      }),
    );

    expect(changes).toBeGreaterThan(30);
    expect(changes * size).toBeLessThanOrEqual(MAX_NODE_ENTRY_BYTES);
    expect(refusal?.message).toContain(String(MAX_NODE_ENTRY_BYTES));
    expect(nodes.get(id)?.title).toBe('Sync');
    expect(nodes.get(id)?.body?.data).toEqual({
      blob: ((changes - 1) % 2 === 0 ? 'a' : 'b').repeat(size),
    });
  });

  it('shares the extension’s lifetime budget with entries, across released nodes', () => {
    const held = world();
    const { nodes, start } = held;

    useUpEntryTotal({
      world: held,
      write: (id, index) =>
        nodes.setExtensionFields({ id, fields: { text: index % 2 === 0 ? 'a' : 'b' } }),
    });

    const next = start();
    const refusal = refusalOf(() =>
      nodes.setExtensionFields({ id: next.id, fields: { status: 'late' } }),
    );

    expect(refusal?.reason).toBe('entry_quota');
    expect(refusal?.message).toContain('extension');
    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: next.id, entry: entryOf('x') }))
        ?.reason,
    ).toBe('entry_quota');
  });
});

describe('whether the tree can carry a node with the fields set', () => {
  it('says a small change fits, and one whose entry would pass the tree’s cap does not', () => {
    const { nodes, start } = world();
    const { id } = start();

    expect(nodes.extensionFieldsFit({ id, fields: { data: { blob: 'x'.repeat(10_000) } } })).toBe(
      true,
    );
    expect(
      nodes.extensionFieldsFit({
        id,
        fields: { data: { blob: 'x'.repeat(15_000) }, text: 'y'.repeat(2_000) },
      }),
    ).toBe(false);
  });

  it('changes nothing', () => {
    const { nodes, start } = world();
    const { id } = start();
    const tree = nodes.tree.next;

    nodes.extensionFieldsFit({ id, fields: { status: 'working', data: { a: 1 } } });

    expect(nodes.get(id)?.status).toBeUndefined();
    expect(nodes.get(id)?.body?.data).toEqual({});
    expect(nodes.tree.next).toBe(tree);
  });

  it('holds when the node ends: the widest form of its entry is what is measured', () => {
    const { nodes, start } = world();
    const { id } = start();
    let blob = 14_000;

    while (nodes.extensionFieldsFit({ id, fields: { data: { blob: 'x'.repeat(blob + 1) } } })) {
      blob++;
    }

    nodes.setExtensionFields({ id, fields: { data: { blob: 'x'.repeat(blob) } } });

    const node = nodes.get(id);

    if (!node) throw new Error('the node is gone');

    const closed = extensionNodeEntry({
      type: 'node_closed',
      position: 1_000,
      at: 1_700_000_000_000,
      node: { ...node, state: 'completed', endedAt: 1_700_000_000_000 },
    });

    expect(JSON.stringify(closed).length).toBeLessThanOrEqual(MAX_TREE_ENTRY_CHARS);
    expect(JSON.stringify(closed)).not.toContain('"data":null');
  });
});

describe('the type of an entry an extension writes', () => {
  it('must be in the namespace of the extension of the node, whoever contributed it', () => {
    const { nodes, start } = world();
    const { id } = start();
    const refusal = refusalOf(() =>
      nodes.emitEntry({ extension: 'notes', id, entry: entryOf('x', 'other.progress') }),
    );

    expect(refusal?.reason).toBe('invalid_entry_type');
    expect(refusal?.message).not.toContain('other.progress');
    expect(
      refusalOf(() =>
        nodes.emitEntry({ extension: 'notes', id, entry: entryOf('x', 'notes-extra.progress') }),
      )?.reason,
    ).toBe('invalid_entry_type');
    expect(
      nodes
        .channel(id)
        .read(0)
        .map((entry) => entry.type),
    ).toEqual(['opened']);
  });
});
