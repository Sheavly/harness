import { createContext, useContext } from 'react';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { MissingViewOwnerError } from './live.errors.js';

/**
 * The owner of the view being drawn, which `ViewFrame` sets around the view's components and
 * nothing else does: `undefined` anywhere else.
 */
export const ViewOwnerContext = createContext<ViewOwner | undefined>(undefined);

/**
 * The owner of the view the calling component is drawn in. `user` is the hook asking, named in
 * the error.
 *
 * @throws MissingViewOwnerError when used outside a `ViewFrame`.
 */
export function useViewOwner(user: string): ViewOwner {
  const owner = useContext(ViewOwnerContext);

  if (owner === undefined) throw new MissingViewOwnerError(user);

  return owner;
}
