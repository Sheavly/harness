import { describe, expect, it } from 'vitest';
import { MAX_NODE_ENTRIES, MAX_NODE_ENTRY_BYTES } from '@sheavly/protocol/node/node.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { refusalOf } from '../../testing/node-refusal.fake.js';
import { NodeRegistry } from '../node-registry.service.js';

useFixedClock();

const entryOf = (data: string) => ({ type: 'notes.progress', version: 1, data, text: 'progress' });

/** A registry with a root agent and a node of `notes.sync`, started with `cursor`. */
function world(cursor: 'sequence' | 'byte' = 'sequence') {
  const nodes = new NodeRegistry();
  const root = nodes.open({ kind: 'agent', title: 'Main' });
  const node = nodes.open({
    kind: 'notes.sync',
    title: 'Sync',
    parent: root.id,
    shape: { version: 3, cursor },
  });

  return { nodes, root, node };
}

describe('a node of an extension’s kind in the registry', () => {
  it('starts with the shape it was contributed with, empty data and no text of its own', () => {
    const { node } = world();

    expect(node.body).toEqual({ version: 3, cursor: 'sequence', data: {} });
  });

  it('is version 1 with a sequence cursor when it was started with no shape', () => {
    const nodes = new NodeRegistry();
    const bare = nodes.open({ kind: 'notes.sync', title: 'Sync' });

    expect(bare.body).toMatchObject({ version: 1, cursor: 'sequence' });
  });

  it('has no body when it is a built-in kind', () => {
    const { root } = world();

    expect(root.body).toBeUndefined();
  });

  it('sets its title, status, data and text as given, and announces one update on the tree', () => {
    const { nodes, node } = world();
    const before = nodes.tree.next;

    const changed = nodes.setExtensionFields({
      id: node.id,
      fields: { title: 'Syncing  notes', status: 'half way', data: { done: 5 }, text: 'Half done' },
    });

    expect(changed).toBe(true);
    expect(nodes.get(node.id)).toMatchObject({
      title: 'Syncing  notes',
      status: 'half way',
      body: { data: { done: 5 }, text: 'Half done' },
    });
    expect(nodes.tree.read(before).map((entry) => entry.type)).toEqual(['updated']);
  });

  it('says nothing changed, and announces nothing, for the values it already has', () => {
    const { nodes, node } = world();
    const fields = { title: 'Sync', data: {} };

    expect(nodes.setExtensionFields({ id: node.id, fields })).toBe(false);
    expect(nodes.tree.read(nodes.tree.next)).toEqual([]);
  });

  it('hands out a copy of its body: changing it changes nothing in the registry', () => {
    const { nodes, node } = world();
    const copy = nodes.get(node.id);

    if (copy?.body) copy.body.version = 99;

    expect(nodes.get(node.id)?.body?.version).toBe(3);
  });

  it('refuses fields for a node that is not an extension’s', () => {
    const { nodes, root } = world();

    expect(
      refusalOf(() => nodes.setExtensionFields({ id: root.id, fields: { title: 'x' } }))?.reason,
    ).toBe('not_an_extension_node');
  });

  it('refuses fields and entries once it ended, and keeps what it had', () => {
    const { nodes, node } = world();

    nodes.setExtensionFields({ id: node.id, fields: { status: 'working' } });
    nodes.endWork({ id: node.id, state: 'completed' });

    expect(
      refusalOf(() => nodes.setExtensionFields({ id: node.id, fields: { status: 'late' } }))
        ?.reason,
    ).toBe('node_closed');
    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf('late') }))
        ?.reason,
    ).toBe('node_closed');
    expect(nodes.get(node.id)?.status).toBe('working');
  });
});

describe('what an extension writes on its node’s channel', () => {
  it('goes on that channel only, after opened, and never on the tree', () => {
    const { nodes, node } = world();
    const treeBefore = nodes.tree.next;

    nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf('one') });

    expect(
      nodes
        .channel(node.id)
        .read(0)
        .map((entry) => entry.type),
    ).toEqual(['opened', 'entry']);
    expect(nodes.tree.next).toBe(treeBefore);
  });

  it('is refused as unknown for another extension’s node, an unknown id and a released one, in the same words', () => {
    const { nodes, node } = world();
    const other = refusalOf(() =>
      nodes.emitEntry({ extension: 'other', id: node.id, entry: entryOf('x') }),
    );
    const unknown = refusalOf(() =>
      nodes.emitEntry({
        extension: 'other',
        id: nodeIdSchema.parse('missing'),
        entry: entryOf('x'),
      }),
    );

    expect(other?.reason).toBe('unknown_node');
    expect(unknown?.reason).toBe('unknown_node');
    expect(other?.message.replace(node.id, '<id>')).toBe(
      unknown?.message.replace('missing', '<id>'),
    );

    nodes.endWork({ id: node.id, state: 'completed' });
    nodes.release(node.id);

    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf('x') }))
        ?.reason,
    ).toBe('unknown_node');
  });

  it('is refused for a built-in node, and for an extension whose name only starts like the node’s', () => {
    const { nodes, root, node } = world();

    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'agent', id: root.id, entry: entryOf('x') }))
        ?.reason,
    ).toBe('unknown_node');
    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'note', id: node.id, entry: entryOf('x') }))
        ?.reason,
    ).toBe('unknown_node');
  });

  it('is refused on a channel that counts bytes, which a numbered entry cannot stand in', () => {
    const { nodes, node } = world('byte');

    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf('x') }))
        ?.reason,
    ).toBe('entries_need_sequence');
  });

  it('is refused past the node’s count, which its changes share, and the node can still end', () => {
    const { nodes, node } = world();

    for (let index = 0; index < MAX_NODE_ENTRIES; index++) {
      nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf('x') });
    }

    const refusal = refusalOf(() =>
      nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf('x') }),
    );

    expect(refusal?.reason).toBe('entry_quota');
    expect(refusal?.message).toContain(String(MAX_NODE_ENTRIES));
    expect(
      refusalOf(() => nodes.setExtensionFields({ id: node.id, fields: { status: 'full' } }))
        ?.reason,
    ).toBe('entry_quota');
    expect(nodes.endWork({ id: node.id, state: 'completed' })).toBe(true);
  });

  it('is refused past the node’s bytes, counts nothing for the entry it refused, and takes a smaller one', () => {
    const { nodes, node } = world();
    const big = entryOf('x'.repeat(100_000));
    let taken = 0;

    while (
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: node.id, entry: big })) ===
      undefined
    ) {
      taken++;
    }

    expect(taken).toBeGreaterThan(5);
    expect(taken * 100_000).toBeLessThanOrEqual(MAX_NODE_ENTRY_BYTES);
    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: node.id, entry: big }))?.message,
    ).toContain(String(MAX_NODE_ENTRY_BYTES));
    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf('s') })),
    ).toBeUndefined();
  });

  it('counts each node’s entries apart', () => {
    const { nodes, root, node } = world();
    const second = nodes.open({ kind: 'notes.sync', title: 'Two', parent: root.id });

    for (let index = 0; index < MAX_NODE_ENTRIES; index++) {
      nodes.emitEntry({ extension: 'notes', id: node.id, entry: entryOf('x') });
    }

    expect(
      refusalOf(() => nodes.emitEntry({ extension: 'notes', id: second.id, entry: entryOf('x') })),
    ).toBeUndefined();
  });
});
