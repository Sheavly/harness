import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { childrenHeld } from './held-children.utils.js';
import type { BoundLog } from './live.types.js';

function isBound(component: ViewComponent): component is BoundLog {
  return component.type === 'log' && component.source !== undefined;
}

/**
 * The bound logs a view holds, in order. A log can only be the root or where `childrenHeld` says a
 * log can stand, so those are the only places looked in; the walk is iterative, so a deep tree
 * cannot overflow the stack.
 */
export function boundLogsOf(root: ViewComponent): BoundLog[] {
  const found: BoundLog[] = [];
  const pending: ViewComponent[] = [root];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (isBound(next)) found.push(next);

    pending.push(...childrenHeld(next).toReversed());
  }

  return found;
}
