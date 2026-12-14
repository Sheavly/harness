import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useUiRuntimeContext } from '../provider/provider.helper.js';
import { useViewRef } from '../view-ref/view-ref.helper.js';
import type { ActionHandle, UseActionParams } from './action.types.js';

/**
 * What one component's action is doing, and how to send it, for the view the component is drawn in
 * (`ViewFrame` says which: a component cannot send for another view). It re-renders when the
 * component's state changes and for no other component's. The state is the runtime's own, the same
 * object until it changes, and the handle is the same object until the state is, so both can be
 * dependencies. An unmount aborts nothing: a request in flight finishes and its state stays with
 * the runtime, which aborts only when it closes. `useAction` sends nothing by itself.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 * @throws MissingViewRefError when used outside a `ViewFrame`.
 */
export function useAction(params: UseActionParams): ActionHandle {
  const { runtime } = useUiRuntimeContext('useAction');
  const view = useViewRef('useAction');
  const { id } = params;
  const subscribe = useCallback(
    (listener: () => void) => runtime.actions().subscribe({ view, id, listener }),
    [runtime, view, id],
  );
  const snapshot = useCallback(() => runtime.actions().state({ view, id }), [runtime, view, id]);
  const state = useSyncExternalStore(subscribe, snapshot);

  // The gesture goes first, so whatever JavaScript puts in it cannot replace the view or the id.
  const dispatch = useCallback<ActionHandle['dispatch']>(
    (gesture) => runtime.actions().dispatch({ ...gesture, view, id }),
    [runtime, view, id],
  );
  const confirm = useCallback<ActionHandle['confirm']>(
    (gesture) => runtime.actions().confirm({ ...gesture, view, id }),
    [runtime, view, id],
  );

  return useMemo(() => ({ state, dispatch, confirm }), [state, dispatch, confirm]);
}
