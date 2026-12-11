import { useCallback, useState, useSyncExternalStore } from 'react';
import type { LiveParams, LiveSnapshot } from '@sheavly/ui-runtime/live/live.types';
import { liveKeyOf } from '@sheavly/ui-runtime/live/live-key.utils';
import { useUiRuntimeContext } from '../provider/provider.helper.js';
import type { UseLiveParams } from './live.types.js';
import { useViewOwner } from './view-owner.helper.js';

/**
 * Keeps the first request seen for a source, owner and tail, so a caller that writes the source
 * inline does not hand the subscription a new dependency, and so a new follow, on every render. It
 * is state, adjusted while rendering when the key changes (React's way to derive state from
 * props), not a ref written during render, so a render React starts and throws away leaves nothing
 * behind.
 */
function useHeldRequest(request: LiveParams): LiveParams {
  const [held, setHeld] = useState(request);

  if (liveKeyOf(held) === liveKeyOf(request)) return held;

  setHeld(request);

  return request;
}

/**
 * The lines of the node a bound log follows, while the component is mounted: it follows the source
 * on the runtime's port for the view it is drawn in (`ViewFrame` says whose), re-renders when
 * the lines change and lets the source go when the last component following it unmounts, which
 * is also what React's development double mount does and undoes. The snapshot is the runtime's
 * own, the same one until the source changes; its lines are RAW text, so a component draws
 * one only through `sgrToRuns` (or a catalogue that does it for it). `idle` is what it says for
 * the render before the subscription starts.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 * @throws MissingViewOwnerError when used outside a `ViewFrame`.
 */
export function useLive(params: UseLiveParams): LiveSnapshot {
  const { runtime } = useUiRuntimeContext('useLive');
  const owner = useViewOwner('useLive');
  const { source, tail } = params;
  const request = useHeldRequest({ source, owner, ...(tail !== undefined && { tail }) });
  const subscribe = useCallback(
    (listener: () => void) => runtime.live().subscribe({ params: request, listener }),
    [runtime, request],
  );
  const snapshot = useCallback(() => runtime.live().snapshot(request), [runtime, request]);

  return useSyncExternalStore(subscribe, snapshot);
}
