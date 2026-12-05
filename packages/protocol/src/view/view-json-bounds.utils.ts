import { jsonBytes } from '../extension/extension.utils.js';
import { MAX_VIEW_JSON_DEPTH } from './view.constants.js';

/**
 * Whether a JSON value a view carries (an action's `payload`, an invocation's `values`, a view's
 * `data`) is within its bounds: at most `maxBytes` serialized (checked first: a cyclic or
 * unserializable value has no size), then at most `MAX_VIEW_JSON_DEPTH` deep, found by a walk
 * without recursion, so a hostile value never reaches a recursive parse and never throws.
 */
export function isJsonWithinBounds(params: { value: unknown; maxBytes: number }): boolean {
  const { value, maxBytes } = params;

  if (jsonBytes(value) > maxBytes) return false;

  const pending = [{ value, depth: 1 }];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.depth > MAX_VIEW_JSON_DEPTH) return false;

    if (typeof next.value === 'object' && next.value !== null) {
      for (const child of Object.values(next.value)) {
        pending.push({ value: child, depth: next.depth + 1 });
      }
    }
  }

  return true;
}
