import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import type { TreeChannelEntry, TreeView } from '@sheavly/protocol/tree/tree.types';
import { applyTreeEntry } from '@sheavly/protocol/tree/tree.utils';
import { AnswerError } from '../errors/client.errors.js';

/**
 * `tree` after `entry`, by the protocol's one rule (`applyTreeEntry`, which leaves an entry that
 * changes nothing as it is). A snapshot holds at most `MAX_TREE_NODES` nodes and as many approvals,
 * and a host's registries refuse past them: a server that sends entries for more is off the
 * contract. The protocol's rule drops an ended node nothing hangs from, but keeps open nodes and the
 * parents of kept ones, which a hostile server can pile up without end (each entry also costs a pass
 * over all of them), so this throws `AnswerError` instead of keeping what it sends.
 */
export function foldTreeEntry(params: { tree: TreeView; entry: TreeChannelEntry }): TreeView {
  const next = applyTreeEntry(params);

  if (next.nodes.length > MAX_TREE_NODES || next.approvals.length > MAX_TREE_NODES) {
    throw new AnswerError({
      route: 'streamChannels',
      cause: `the tree holds more than ${String(MAX_TREE_NODES)} nodes or approvals`,
    });
  }

  return next;
}
