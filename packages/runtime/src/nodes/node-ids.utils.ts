import type { ResumedTree } from './nodes.types.js';

/**
 * The ids of the nodes a stored tree channel holds, for `NodeIds.readStored`'s `known`: none for a
 * conversation with no tree stored, or one whose tree cannot be gone on from.
 */
export function treeNodeIdsOf(resumed: ResumedTree | undefined): string[] {
  if (!resumed || !('tree' in resumed)) return [];

  return resumed.tree.nodes.map((node) => node.id);
}
