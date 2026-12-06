import { MAX_VIEW_BYTES } from '@sheavly/protocol/view/component.constants';
import { resolveCore } from '@sheavly/protocol/view/view-fallback.utils';
import { isJsonWithinBounds } from '@sheavly/protocol/view/view-json-bounds.utils';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { WidthClass } from '../catalogue/catalogue.types.js';
import { applyWidthClass } from './resolve-width.utils.js';

/**
 * What to draw for a wire component (or a view's root), for a UI that implements the 16 core
 * components: the fallback algorithm of the spec (§9.3), then the structural rule of the width
 * class. A known component is kept; any other (an unknown type, an extended one, a known one with
 * a prop this version does not know) becomes its `fallback`, else its `alt` as text, else a
 * muted marker, and NEVER shows its children, which a future gate (a `confirm`-like type) may
 * hold. The result is made of valid core components only, so a catalogue is only ever called with
 * those: an unknown component never reaches a UI's code. A view a newer writer sent arrives here
 * with such components in it: the protocol keeps them as opaque nodes (`type`, `id`, `alt`,
 * `fallback`, `children`) wherever a container holds components, and this is where they degrade.
 *
 * It never throws: a value over a view's size or JSON depth (the bounds the protocol checks
 * before any recursive parse) or one that cannot be serialized is shown as the marker. Extended
 * components are reserved by name in the protocol without a schema or a degradation rule, so
 * today every one of them takes this path whatever a UI registers; the runtime's capabilities say
 * what a UI draws, and the native path for an extended component joins here when the protocol
 * builds one.
 */
export function resolve(params: { node: unknown; widthClass: WidthClass }): ViewComponent {
  const { node, widthClass } = params;

  if (!isJsonWithinBounds({ value: node, maxBytes: MAX_VIEW_BYTES })) {
    return resolveCore(undefined);
  }

  return applyWidthClass({ root: resolveCore(node), widthClass });
}
