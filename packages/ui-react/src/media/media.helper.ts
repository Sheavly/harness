import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { MediaSession } from '@sheavly/ui-runtime/media/media.types';
import { useUiRuntimeContext } from '../provider/provider.helper.js';
import { useViewRef } from '../view-ref/view-ref.helper.js';
import { NOT_MOUNTED_SNAPSHOT } from './media.constants.js';
import type { MediaHandle, UseMediaParams } from './media.types.js';

const noStop = (): void => undefined;

/**
 * The media component `id` of the view the calling component is drawn in (`ViewFrame` says which: a
 * component cannot mount another view's), for as long as it is mounted. It mounts a session in an
 * effect and disposes it when the component unmounts (or its view or id change), so the frames of
 * its stream stop with it and nothing it was sent after goes anywhere, which is also what React's
 * development double mount does and undoes. It re-renders when the snapshot changes (a new frame,
 * the capture, the end of the session) and for no other component's. The frame in the snapshot is
 * the runtime's shared, frozen one: draw it, never write to its bytes, and never make a URL from
 * them without checking their type and first bytes again.
 *
 * `send` takes the user's events as they are (see the runtime's media guide) and `capture` only a
 * gesture the user made: pass `trusted: event.isTrusted`. A key event of Escape releases the
 * capture and goes nowhere, so a component forwards every key event while captured and leaves
 * Escape to the runtime.
 *
 * @throws MissingUiRuntimeProviderError when used outside a `UiRuntimeProvider`.
 * @throws MissingViewRefError when used outside a `ViewFrame`.
 */
export function useMedia(params: UseMediaParams): MediaHandle {
  const { runtime } = useUiRuntimeContext('useMedia');
  const view = useViewRef('useMedia');
  const { id } = params;
  const [session, setSession] = useState<MediaSession | undefined>(undefined);

  useEffect(() => {
    const mounted = runtime.media().mount({ view, id });

    setSession(mounted);

    return () => {
      mounted?.dispose();
      setSession(undefined);
    };
  }, [runtime, view, id]);

  const subscribe = useCallback(
    (listener: () => void) => session?.subscribe(listener) ?? noStop,
    [session],
  );
  const read = useCallback(() => session?.snapshot() ?? NOT_MOUNTED_SNAPSHOT, [session]);
  const snapshot = useSyncExternalStore(subscribe, read);

  const capture = useCallback<MediaHandle['capture']>(
    (gesture) => session?.capture(gesture) ?? { ok: false, reason: 'closed' },
    [session],
  );
  const release = useCallback<MediaHandle['release']>(() => session?.release(), [session]);
  const send = useCallback<MediaHandle['send']>(
    (event) => session?.send(event) ?? { ok: false, reason: 'closed' },
    [session],
  );

  return useMemo(() => ({ snapshot, capture, release, send }), [snapshot, capture, release, send]);
}
