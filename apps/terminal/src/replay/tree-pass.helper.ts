import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { openChannel } from './channel-reader.helper.js';
import type { FilePool } from './file-pool.service.js';
import { isTreeEntry } from './replay-entry.utils.js';
import type { ChannelFile } from './replay.types.js';

/**
 * The tree as its channel's file leaves it: every entry folded in, one at a time, by the
 * protocol's one rule (`applyTreeEntry`). It is what names the nodes and the main agents before
 * the channels are merged, and costs one read of the tree's file, which holds the nodes and the
 * conversation's notices, never an agent's output. It is the END state: it must never seed the fold
 * that draws entries, which starts empty and folds as it goes. A conversation with no tree channel
 * has the empty tree.
 */
export async function readTree(params: {
  files: readonly ChannelFile[];
  pool: FilePool;
}): Promise<TreeView> {
  const { files, pool } = params;
  const file = files.find(({ channel }) => channel === TREE_CHANNEL_NAME);
  let tree = emptyTree();

  if (file === undefined) return tree;

  for await (const entry of openChannel({ channel: file, pool }).entries) {
    if (isTreeEntry(entry)) tree = applyTreeEntry({ tree, entry });
  }

  return tree;
}
