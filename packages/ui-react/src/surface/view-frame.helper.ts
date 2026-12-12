import { createElement, memo, useMemo, type ReactNode } from 'react';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import { renderTree } from '@sheavly/ui-runtime/render/render.utils';
import { ViewOwnerContext } from '../live/view-owner.helper.js';
import { useUiRuntimeContext } from '../provider/provider.helper.js';
import { useHeldViewRef, ViewRefContext } from '../view-ref/view-ref.helper.js';
import type { ViewFrameProps } from './surface.types.js';
import { ViewBoundary } from './view-boundary.service.js';

/**
 * The tree of one view drawn through the catalogue. It is drawn again only for a new view, so a
 * parent that re-renders for another reason does not draw it again.
 */
const ViewBody = memo(function ViewBody(props: ViewFrameProps): ReactNode {
  const { runtime, catalogue } = useUiRuntimeContext('ViewFrame');
  const { view } = props;

  const tree = useMemo(
    () => renderTree({ catalogue, root: view.root, widthClass: runtime.widthClass() }),
    [view, catalogue, runtime],
  );

  const ref = useHeldViewRef({ owner: view.owner, key: view.key });

  // The owner is what `useLive` follows a source on behalf of, and the ref is the view a component
  // acts on: only a frame sets them, so a component cannot name another view.
  return createElement(
    ViewRefContext,
    { value: ref },
    createElement(ViewOwnerContext, { value: view.owner }, tree),
  );
});

/**
 * One view drawn through the catalogue inside the provider's `frame`, which names its owner
 * (spec §8.3): what `Surface` draws for each view, and what an app that places views itself with
 * `useViews` draws instead of the tree, so the frame is not the app's to forget. A component of
 * the view that throws leaves the frame standing around the provider's `failed`, and calls its
 * `onViewError`; a changed revision of the view tries again.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 */
export function ViewFrame(props: ViewFrameProps): ReactNode {
  const { frame, failed, onViewError } = useUiRuntimeContext('ViewFrame');
  const { view } = props;
  const attribution = useMemo(() => attributionOf(view), [view]);

  return frame({
    attribution,
    children: createElement(
      ViewBoundary,
      { attribution, revision: view.rev, failed, onViewError },
      createElement(ViewBody, { view }),
    ),
  });
}
