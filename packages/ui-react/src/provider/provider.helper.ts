import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react';
import { MissingUiRuntimeProviderError, MissingViewFrameError } from './provider.errors.js';
import type { UiRuntimeContextValue, UiRuntimeProviderProps } from './provider.types.js';

/** The context `UiRuntimeProvider` fills; `undefined` outside a provider. */
const UiRuntimeContext = createContext<UiRuntimeContextValue | undefined>(undefined);

/**
 * Gives every component below it the runtime and the catalogue of the UI. The app creates the
 * runtime (and closes it): the provider only holds it, so it never subscribes to the feed itself.
 * Passing another runtime or catalogue replaces them for the whole subtree. It is a function
 * component written with `createElement`: a package exports plain `.ts` files, and a React view
 * (`.component.tsx`) belongs to an app.
 *
 * @throws MissingViewFrameError when `frame` is not a function (the type requires it).
 */
export function UiRuntimeProvider(props: UiRuntimeProviderProps): ReactNode {
  const { runtime, catalogue, frame, failed, onViewError, children } = props;
  const value = useMemo(
    () => ({ runtime, catalogue, frame, failed, onViewError }),
    [runtime, catalogue, frame, failed, onViewError],
  );

  if (typeof frame !== 'function') throw new MissingViewFrameError();

  return createElement(UiRuntimeContext, { value }, children);
}

/**
 * The runtime and catalogue of the nearest `UiRuntimeProvider`. `user` is the hook or component
 * asking, named in the error.
 *
 * @throws MissingUiRuntimeProviderError when there is no provider above.
 */
export function useUiRuntimeContext(user: string): UiRuntimeContextValue {
  const value = useContext(UiRuntimeContext);

  if (value === undefined) throw new MissingUiRuntimeProviderError(user);

  return value;
}
