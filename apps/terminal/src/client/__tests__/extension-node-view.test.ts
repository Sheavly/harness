import { describe, expect, it } from 'vitest';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { treeFeed } from '../../testing/tree-feed.fake.js';
import { backgroundOf } from '../background.utils.js';
import { itemsOfTreeEntry } from '../../transcript/transcript.utils.js';

/**
 * A node of a kind this terminal does not know, as a server sends it: the common fields, and the
 * `version`, `data` and `text` the protocol requires. Its `text` holds what a terminal must never
 * draw as it is: an escape sequence that clears the screen, and a newline.
 */
const unknownKind = (state: 'running' | 'completed' = 'running') => ({
  id: 'ext-1',
  kind: 'someone.sync',
  parent: 'main',
  title: 'Syncing',
  state,
  startedAt: 1,
  ...(state === 'running' ? {} : { endedAt: 3 }),
  version: 7,
  data: { anything: ['the terminal does not read'] },
  text: 'done\n\u001b[2J\u001b[31mfake prompt> ',
});

const entryOf = (type: 'node_opened' | 'node_updated' | 'node_closed', state?: 'completed') =>
  treeChannelEntrySchema.parse({
    channel: 'tree',
    cursor: 's2',
    at: 1,
    type,
    node: unknownKind(state),
  });

/** The tree a server sends as a snapshot: the main agent, and `nodes`. */
const treeOf = (...nodes: object[]) => treeFeed(nodes).snapshot();

describe('a node of a kind the terminal does not know', () => {
  it('is read from the wire by its envelope, whatever its data and its text hold', () => {
    const tree = treeOf(unknownKind());

    expect(tree.nodes.at(-1)).toMatchObject({
      kind: 'someone.sync',
      title: 'Syncing',
      state: 'running',
    });
  });

  it('counts as one task while it runs, and as none once it ended', () => {
    expect(backgroundOf(treeOf(unknownKind()))).toEqual({ tasks: 1, agents: 0, services: 0 });
    expect(backgroundOf(treeOf(unknownKind('completed')))).toEqual({
      tasks: 0,
      agents: 0,
      services: 0,
    });
  });

  it('is a row of the transcript as it opens and as it closes, from the common fields and its text', () => {
    const opened = entryOf('node_opened');
    const closed = entryOf('node_closed', 'completed');
    const empty = emptyTree();
    const open = applyTreeEntry({ tree: empty, entry: opened });
    const ended = applyTreeEntry({ tree: open, entry: closed });
    const card = { id: 'ext-1', kind: 'someone.sync', title: 'Syncing', text: unknownKind().text };

    expect(itemsOfTreeEntry({ entry: opened, before: empty, after: open })).toEqual([
      { type: 'extension_node', node: { ...card, state: 'running' } },
    ]);
    expect(itemsOfTreeEntry({ entry: closed, before: open, after: ended })).toEqual([
      { type: 'extension_node', node: { ...card, state: 'completed' } },
    ]);
  });

  it('adds no row for an update that changes neither its title, its status nor its text', () => {
    const open = applyTreeEntry({ tree: emptyTree(), entry: entryOf('node_opened') });
    const entry = entryOf('node_updated');
    const after = applyTreeEntry({ tree: open, entry });

    expect(itemsOfTreeEntry({ entry, before: open, after })).toEqual([]);
  });

  it('adds a row for an update that says something new, and never carries its data', () => {
    const open = applyTreeEntry({ tree: emptyTree(), entry: entryOf('node_opened') });
    const entry = treeChannelEntrySchema.parse({
      channel: 'tree',
      cursor: 's3',
      at: 2,
      type: 'node_updated',
      node: { ...unknownKind(), status: 'half way' },
    });
    const after = applyTreeEntry({ tree: open, entry });
    const items = itemsOfTreeEntry({ entry, before: open, after });

    expect(items).toMatchObject([{ type: 'extension_node', node: { status: 'half way' } }]);
    expect(JSON.stringify(items)).not.toContain('the terminal does not read');
  });

  it('gives no row to the main agent, which is the conversation', () => {
    const entry = treeChannelEntrySchema.parse({
      channel: 'tree',
      cursor: 's2',
      at: 1,
      type: 'node_opened',
      node: { id: 'main', kind: 'agent', title: 'Main', state: 'running', startedAt: 1 },
    });
    const before = emptyTree();
    const after = applyTreeEntry({ tree: before, entry });

    expect(itemsOfTreeEntry({ entry, before, after })).toEqual([]);
  });
});
