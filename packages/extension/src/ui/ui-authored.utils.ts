import { EXTENDED_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { isRecord, pathKey } from '@sheavly/protocol/view/view-bounds.utils';
import { MAX_UI_ISSUES, MAX_AUTHORED_WALK_DEPTH } from './ui.constants.js';
import type { UiIssue, UiPolicy } from './ui.types.js';

/** One place in the authored value still to look at. */
type Pending = { node: unknown; path: string; depth: number };

/** Whether `type` names an extended component: reserved by the catalogue, not on the wire yet. */
function isExtendedType(type: unknown): boolean {
  return typeof type === 'string' && (EXTENDED_COMPONENT_TYPES as readonly string[]).includes(type);
}

/** What one authored object uses that the manifest may not declare: a proposed component, a stream. */
function undeclaredUse(params: { node: Record<string, unknown>; path: string; policy: UiPolicy }) {
  const { node, path, policy } = params;
  const issues: UiIssue[] = [];

  if (isExtendedType(node.type) && !policy.proposed.has(String(node.type))) {
    issues.push({ path, code: 'proposed_not_opted_in' });
  }

  const { source } = node;

  if (
    isRecord(source) &&
    source.kind === 'frames' &&
    typeof source.stream === 'string' &&
    !policy.streams.has(source.stream)
  ) {
    issues.push({ path: `${path}.source`, code: 'undeclared_stream' });
  }

  return issues;
}

/** The places directly inside `node`; an action's `payload` is the author's static data and is not looked into. */
function childrenOf(item: Pending): Pending[] {
  const { node, path, depth } = item;
  const below = depth + 1;

  if (Array.isArray(node)) {
    return node.map((child: unknown, index) => ({
      node: child,
      path: `${path}.${String(index)}`,
      depth: below,
    }));
  }

  if (!isRecord(node)) return [];

  return Object.keys(node)
    .filter((key) => key !== 'payload')
    .map((key) => ({ node: node[key], path: `${path}.${pathKey(key)}`, depth: below }));
}

/**
 * What an authored value uses that its manifest does not declare, before `normaliseView` sees it:
 * a component of an extended type the extension did not propose (`proposed_not_opted_in`), and a
 * `frames` source whose stream it did not declare (`undeclared_stream`). Neither can reach the
 * wire yet, so the normaliser would refuse them as unknown, and a refusal that says which
 * declaration is missing is the one an author can act on. Looks at every object by shape, without
 * recursion, at most `MAX_AUTHORED_WALK_DEPTH` levels down (a deeper value is the normaliser's to
 * refuse), and needs the value's size already checked. Paths are keys and indexes only.
 */
export function undeclaredAuthoredUse(params: {
  authored: unknown;
  policy: UiPolicy;
  root: string;
}): UiIssue[] {
  const { authored, policy, root } = params;
  const issues: UiIssue[] = [];
  const pending: Pending[] = [{ node: authored, path: root, depth: 0 }];

  while (pending.length > 0 && issues.length < MAX_UI_ISSUES) {
    const item = pending.pop();

    if (!item) break;

    if (isRecord(item.node)) {
      issues.push(...undeclaredUse({ node: item.node, path: item.path, policy }));
    }

    // A loop, not a spread: an array of a million elements would overflow the call's arguments.
    if (item.depth < MAX_AUTHORED_WALK_DEPTH) {
      for (const child of childrenOf(item).toReversed()) pending.push(child);
    }
  }

  return issues.slice(0, MAX_UI_ISSUES);
}
