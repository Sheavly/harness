import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useUiRuntimeContext } from '../provider/provider.helper.js';
import { useViewRef } from '../view-ref/view-ref.helper.js';
import type { LocalHandle, LocalWriters, UseLocalParams } from './local.types.js';

/**
 * What the user changed in one component, and how to change it, for the view the component is
 * drawn in (`ViewFrame` says which: a component cannot write to another view's state). It
 * re-renders when what the runtime holds for the component changes and for no other component's.
 * `local` is the runtime's own snapshot, the same object until it changes; the writers are the
 * same functions for as long as the runtime, the view and the id are, and the handle is the same
 * object until `local` changes, so all of them can be dependencies. The state is the runtime's, not
 * React's: it survives the component unmounting and a view put again, and nothing here sends it.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 * @throws MissingViewRefError when used outside a `ViewFrame`.
 */
export function useLocal(params: UseLocalParams): LocalHandle {
  const { runtime } = useUiRuntimeContext('useLocal');
  const view = useViewRef('useLocal');
  const { id } = params;
  const subscribe = useCallback(
    (listener: () => void) => runtime.local().subscribe({ view, id, listener }),
    [runtime, view, id],
  );
  const snapshot = useCallback(() => runtime.local().read({ view, id }), [runtime, view, id]);
  const local = useSyncExternalStore(subscribe, snapshot);
  const writers = useMemo<LocalWriters>(() => {
    const ref = { view, id };

    return {
      fill: ({ field, value }) => runtime.local().fill({ ...ref, field, value }),
      select: (values) => runtime.local().select({ ...ref, values }),
      setOpen: (open) => runtime.local().setOpen({ ...ref, open }),
      sortBy: (by) => runtime.local().sortBy({ ...ref, by }),
      reset: () => runtime.local().reset(ref),
    };
  }, [runtime, view, id]);

  return useMemo(() => ({ local, ...writers }), [local, writers]);
}
