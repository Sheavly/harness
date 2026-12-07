import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { ViewSurface, WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { viewId } from '@sheavly/ui-runtime/runtime/runtime-placement.utils';
import type { ResolvedView, ViewRef } from '@sheavly/ui-runtime/runtime/runtime.types';
import { useUiRuntimeContext } from '../provider/provider.helper.js';

/**
 * The views the runtime places on `surface`, ordered by `placedAt`: for an app that places views
 * itself. It re-renders when something on the surface is added, changed, reordered or removed. The
 * array is the runtime's own, the same one until the surface changes.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 */
export function useViews(surface: ViewSurface): readonly ResolvedView[] {
  const { runtime } = useUiRuntimeContext('useViews');
  const subscribe = useCallback(
    (listener: () => void) => runtime.subscribeSurface({ surface, listener }),
    [runtime, surface],
  );
  const snapshot = useCallback(() => runtime.views(surface), [runtime, surface]);

  return useSyncExternalStore(subscribe, snapshot);
}

/**
 * Keeps the first `ref` seen for a view's id, so a caller that writes `{ owner, key }` inline does
 * not hand the subscription a new dependency on every render.
 */
function useHeldRef(ref: ViewRef): ViewRef {
  const held = useRef(ref);

  if (viewId(held.current) !== viewId(ref)) held.current = ref;

  return held.current;
}

/**
 * One view by owner and key, or `undefined` while there is none. It re-renders for that view's
 * changes and no other view's: a component that reads a view is not touched by its neighbours.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 */
export function useView(ref: ViewRef): ResolvedView | undefined {
  const { runtime } = useUiRuntimeContext('useView');
  const held = useHeldRef(ref);
  const subscribe = useCallback(
    (listener: () => void) => runtime.subscribeView({ ref: held, listener }),
    [runtime, held],
  );
  const snapshot = useCallback(() => runtime.view(held), [runtime, held]);

  return useSyncExternalStore(subscribe, snapshot);
}

/**
 * The width class the runtime resolves for. It is fixed when the runtime is created (the runtime
 * has no setter and no notification for it), so this never re-renders: an app whose width changes
 * creates another runtime and passes it to the provider.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 */
export function useWidthClass(): WidthClass {
  return useUiRuntimeContext('useWidthClass').runtime.widthClass();
}
