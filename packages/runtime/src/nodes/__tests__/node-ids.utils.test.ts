import { StoreError } from '@sheavly/core/errors/store.errors';
import { describe, expect, it } from 'vitest';
import type { ResumedTree } from '../nodes.types.js';
import { treeNodeIdsOf } from '../node-ids.utils.js';

const WITH_NODES = {
  next: 3,
  last: { cursor: 's2', at: 1 },
  tree: { nodes: [{ id: 'a1' }, { id: 'x7' }], approvals: [] },
} as unknown as ResumedTree;

describe('the node ids of a stored tree', () => {
  it('are the ids of the nodes the tree holds, for a node that keeps no channel of its own too', () => {
    expect(treeNodeIdsOf(WITH_NODES)).toEqual(['a1', 'x7']);
  });

  it('are none for a conversation with no tree stored', () => {
    expect(treeNodeIdsOf(undefined)).toEqual([]);
  });

  it('are none for a tree that cannot be gone on from', () => {
    const failure = new StoreError({ reason: 'invalid', message: 'a damaged entry' });

    expect(treeNodeIdsOf({ failure })).toEqual([]);
  });
});
