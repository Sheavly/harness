import { MAX_VIEW_BYTES } from '@sheavly/protocol/view/component.constants';
import { resolveCore } from '@sheavly/protocol/view/view-fallback.utils';
import { isJsonWithinBounds } from '@sheavly/protocol/view/view-json-bounds.utils';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { WidthClass } from '../catalogue/catalogue.types.js';
import { resolveWithMedia } from './resolve-media.utils.js';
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
 * before any recursive parse) or one that cannot be serialized is shown as the marker.
 *
 * `media` is the one extended component with a schema and a native path. For a UI that announced
 * it (`media: true`) a `media` component that passes its schema is kept as it is, at the root or
 * in any stack, section or list, and its catalogue draws it; one that does not pass, one in a
 * place nothing is shown from, and every other extended component degrade as above. For a UI that
 * did not announce it, `media` degrades to its section like any other, so such a UI's tree holds
 * core components only. The other extended components have no schema yet and always degrade; the
 * native path for each joins here when the protocol builds it. The tree is typed as the core's
 * components: a `media` node in it is for the UI that announced it, and walkers leave a type they
 * do not know alone.
 */
export function resolve(params: {
  node: unknown;
  widthClass: WidthClass;
  /** Whether the UI announced `media`; false (the default) resolves as a core-only UI. */
  media?: boolean;
}): ViewComponent {
  const { node, widthClass, media = false } = params;

  if (!isJsonWithinBounds({ value: node, maxBytes: MAX_VIEW_BYTES })) {
    return resolveCore(undefined);
  }

  return applyWidthClass({
    root: media ? resolveWithMedia(node) : resolveCore(node),
    widthClass,
  });
}
