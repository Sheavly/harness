import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type { ViewRef } from './runtime.types.js';

/**
 * A string that names one component of one view, for a registry keyed by string. It is made of the
 * parts of the name (the kind of owner, its extension, the view's key, the component's id), each
 * written as its length and then itself, so no two different (view, component) pairs give the same
 * string whatever characters any part holds: the lengths say where each part ends. (Joining the
 * parts with a separator would not: an extension `a/b` with key `c` and an extension `a` with key
 * `b/c` are the same text.)
 */
export function slotKey(params: { view: ViewRef; id: ComponentId }): string {
  const { owner, key } = params.view;
  const parts = [owner.by === 'harness' ? 'h' : `e${owner.extension}`, key, params.id];

  return parts.map((part) => `${String(part.length)}:${part}`).join('');
}
