import { isCoreComponentType, isRecord } from '@sheavly/protocol/view/view-bounds.utils';

/** The components directly inside a core container, where a component of any type may stand. */
function childrenOf(node: Record<string, unknown>): unknown[] {
  const held: unknown = node.type === 'list' ? node.items : node.children;

  return node.type === 'stack' || node.type === 'section' || node.type === 'list'
    ? Array.from<unknown>(Array.isArray(held) ? held : [])
    : [];
}

/**
 * How many components of a type this version does not know `resolve` replaces in a view's root:
 * the outermost ones, found through the core containers (a node inside an unknown one is never
 * reached, so it is never counted). Iterative, over a root the protocol has already bounded.
 */
export function countUnknownComponents(root: unknown): number {
  const pending: unknown[] = [root];
  let count = 0;

  while (pending.length > 0) {
    const node = pending.pop();

    if (!isRecord(node)) continue;

    if (typeof node.type === 'string' && !isCoreComponentType(node.type)) count += 1;
    else pending.push(...childrenOf(node));
  }

  return count;
}
