import { createContext, useContext, useState } from 'react';
import { sameOwner } from '@sheavly/protocol/views/views.utils';
import type { ViewRef } from '@sheavly/ui-runtime/runtime/runtime.types';
import { MissingViewRefError } from './view-ref.errors.js';

/**
 * The view being drawn, by the owner the host stamped on it and its key, which `ViewFrame` sets
 * around the view's components and nothing else does: `undefined` anywhere else. It never comes
 * from props, so a component cannot name another view.
 */
export const ViewRefContext = createContext<ViewRef | undefined>(undefined);

/**
 * The view the calling component is drawn in. The object is the same one for as long as the view's
 * owner and key are, whatever else about the view changes, so it is safe as a subscription's
 * dependency. `user` is the hook asking, named in the error.
 *
 * @throws MissingViewRefError when used outside a `ViewFrame`.
 */
export function useViewRef(user: string): ViewRef {
  const ref = useContext(ViewRefContext);

  if (ref === undefined) throw new MissingViewRefError(user);

  return ref;
}

/**
 * Keeps the first ref seen for an owner and key, so a view put again (a new object each time, with
 * the same owner and key) does not hand its components a new ref. It is state adjusted while
 * rendering, as `useLive` does, not a ref written during render.
 */
export function useHeldViewRef(ref: ViewRef): ViewRef {
  const [held, setHeld] = useState(ref);

  if (held.key === ref.key && sameOwner(held.owner)(ref.owner)) return held;

  setHeld(ref);

  return ref;
}
