import { describe, expect, it } from 'vitest';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { treeFeed } from '../../testing/tree-feed.fake.js';
import { backgroundOf } from '../background.utils.js';
import { itemsOfTreeEntry } from '../transcript.utils.js';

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

  it('adds no line to the transcript as it opens, changes and closes, and never reaches its text', () => {
    let before = applyTreeEntry({ tree: emptyTree(), entry: entryOf('node_opened') });

    for (const type of ['node_opened', 'node_updated', 'node_closed'] as const) {
      const entry = entryOf(type, type === 'node_closed' ? 'completed' : undefined);
      const after = applyTreeEntry({ tree: before, entry });

      expect(itemsOfTreeEntry({ entry, before, after })).toEqual([]);
      before = after;
    }
  });
});
