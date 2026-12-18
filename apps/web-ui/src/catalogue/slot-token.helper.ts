import { useId } from 'react';
import { NOT_TOKEN_CHARACTER, TOKEN_PREFIX } from './catalogue.constants.js';

/**
 * An id, name or reference token for this component and one purpose of it (`heading`, `body`...):
 * `v-` and what React gives the instance, so it is unique in the page and the same on every render,
 * and no string of a view is ever in it. A view's own string in an `id` or a `name` could clobber
 * `document.location` or `document.body` (`id="location"`), so the catalogue never uses one.
 *
 * @param purpose a word of this module's own (lowercase letters, digits and `-`), never a view string.
 */
export function useSlotToken(purpose: string): string {
  const base = useId().toLowerCase().replace(NOT_TOKEN_CHARACTER, '');

  return `${TOKEN_PREFIX}${base}-${purpose}`;
}
