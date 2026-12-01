import { describe, expect, it } from 'vitest';
import { MAX_RESTART_LOST_NODES } from '../../node/node.constants.js';
import { treeChannelEntrySchema } from '../tree.validator.js';
import { applyTreeEntry, emptyTree } from '../tree.utils.js';

// The schema is a plain object: a key it does not define (a title, a text) is stripped when the entry
// is parsed, not refused. What a written entry holds is pinned where it is written.

const lost = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `task-${String(index)}`, kind: 'command' }));

/** A `server_restarted` entry of the tree channel: `more` replaces what the default holds. */
const restarted = (more: object = {}) => ({
  channel: 'tree',
  cursor: 's9',
  at: 5,
  type: 'server_restarted',
  lostNodes: [
    { id: 'agent-1', kind: 'agent' },
    { id: 'task-1', kind: 'command' },
    { id: 'dev', kind: 'service' },
    { id: 'n1', kind: 'notes.sync' },
  ],
  lostNodeCount: 4,
  approvalsGivenUp: 1,
  ...more,
});
const accepts = (value: unknown) => treeChannelEntrySchema.safeParse(value).success;

describe('the server_restarted entry of the tree channel', () => {
  it.each([
    ['nodes of every kind and an approval given up', restarted()],
    ['only approvals given up', restarted({ lostNodes: [], lostNodeCount: 0 })],
    [
      'a list cut at the bound, with the true count',
      restarted({ lostNodes: lost(MAX_RESTART_LOST_NODES), lostNodeCount: 5_000 }),
    ],
  ])('accepts %s', (_name, value) => {
    expect(accepts(value)).toBe(true);
  });

  it.each([
    [
      'a list over the bound',
      restarted({ lostNodes: lost(MAX_RESTART_LOST_NODES + 1), lostNodeCount: 21 }),
    ],
    ['a count below the nodes listed', restarted({ lostNodeCount: 3 })],
    ['a negative count of nodes', restarted({ lostNodes: [], lostNodeCount: -1 })],
    ['a negative count of approvals', restarted({ approvalsGivenUp: -1 })],
    ['a count that is not whole', restarted({ approvalsGivenUp: 1.5 })],
    ['no count of approvals', restarted({ approvalsGivenUp: undefined })],
    ['a kind that is not one', restarted({ lostNodes: [{ id: 'a', kind: 'process' }] })],
    ['a node id that is not one', restarted({ lostNodes: [{ id: 'A B', kind: 'agent' }] })],
  ])('refuses %s', (_name, value) => {
    expect(accepts(value)).toBe(false);
  });

  it('changes nothing in the tree it is folded into', () => {
    const tree = emptyTree();
    const parsed = treeChannelEntrySchema.parse(restarted());

    expect(applyTreeEntry({ tree, entry: parsed })).toBe(tree);
  });
});
