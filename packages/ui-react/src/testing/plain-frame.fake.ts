import { createElement } from 'react';
import type { ViewFrameRender } from '../provider/provider.types.js';

/**
 * The simplest frame a React UI can supply: a `<div>` holding the attribution label as text, then
 * the view. A real UI draws its own (an Ink `<Box>`, a styled `<div>`); this is what tests and
 * the conformance proof use, so the owner of every view shows as text.
 */
export function plainFrame(): ViewFrameRender {
  return ({ attribution, children }) => createElement('div', null, attribution.label, children);
}
