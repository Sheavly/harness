import { createElement, Fragment, memo, type ReactNode } from 'react';
import { viewId } from '@sheavly/ui-runtime/runtime/runtime-placement.utils';
import { useUiRuntimeContext } from '../provider/provider.helper.js';
import { useView, useViews } from '../views/views.helper.js';
import type { SurfaceProps, SurfaceViewProps } from './surface.types.js';
import { ViewFrame } from './view-frame.helper.js';

/**
 * One view, drawn in its frame. It reads its own view, so a change to another view does not reach
 * it, and the same identity means the same view, so the surface re-rendering is not a reason to
 * draw it again. Its tree is drawn again only when its view is a new one.
 */
const SurfaceView = memo(
  function SurfaceView(props: SurfaceViewProps): ReactNode {
    const view = useView(props.viewRef);

    return view === undefined ? null : createElement(ViewFrame, { view });
  },
  (before, after) => before.identity === after.identity,
);

/**
 * Draws the views the runtime places on a surface, in the runtime's order, each through the
 * catalogue and always inside the provider's `frame`, which names its owner (spec §8.3): a
 * surface cannot be drawn without one. A view whose component throws is replaced by the
 * provider's `failed` inside its own frame, and the other views are not touched.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 */
export function Surface(props: SurfaceProps): ReactNode {
  useUiRuntimeContext('Surface');

  const views = useViews(props.name);

  return createElement(
    Fragment,
    null,
    ...views.map((view) => {
      const identity = viewId(view);

      return createElement(SurfaceView, {
        key: identity,
        identity,
        viewRef: { owner: view.owner, key: view.key },
      });
    }),
  );
}
