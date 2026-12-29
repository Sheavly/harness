import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { PROMPT_KEY_PREFIX } from './views.constants.js';

/** What a transcript row is, for its look: what the user sent, or anything else. Never from a view's own text. */
export function rowKindOf(view: ResolvedView): 'prompt' | 'item' {
  return view.owner.by === 'harness' && view.key.startsWith(PROMPT_KEY_PREFIX) ? 'prompt' : 'item';
}
