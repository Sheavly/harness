import { createElement, StrictMode, type ReactNode } from 'react';
import type { ActionPort } from '@sheavly/ui-runtime/action/action.types';
import type {
  Catalogue,
  ExtendedComponentType,
  WidthClass,
} from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { SourcePort } from '@sheavly/ui-runtime/live/live.types';
import type { MediaTimers } from '@sheavly/ui-runtime/media/media.types';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { entryEvent } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { UiRuntimeProvider } from '../provider/provider.helper.js';
import type { UiRuntimeProviderProps } from '../provider/provider.types.js';
import { plainFrame } from './plain-frame.fake.js';
import { inActExpectingErrors, mountExpectingErrors, rendererTextOf } from './react-render.fake.js';
import { spyRuntime } from './spy-runtime.fake.js';

/**
 * A runtime on a hand-driven feed with `children` mounted under a provider by the test renderer:
 * `emit` delivers a wire entry inside `act`, `active()` counts the subscriptions React still holds
 * on the runtime, `listening()` those the runtime holds on the feed. `strict` mounts in
 * `StrictMode`, which calls each render and each effect twice. The frame is `plainFrame()` unless
 * `frame` says otherwise; `failed` and `onViewError` go to the provider; `thrown` lists the
 * messages of errors the catalogue throws on purpose, which React may log when a boundary catches them.
 */
export function startSession(
  params: {
    catalogue: Catalogue<ReactNode>;
    children: ReactNode;
    strict?: boolean;
    widthClass?: WidthClass;
    sources?: SourcePort;
    actions?: ActionPort;
    timers?: MediaTimers;
    /** The extended components the UI announces (none unless said). */
    components?: ExtendedComponentType[];
    thrown?: readonly string[];
  } & Partial<Pick<UiRuntimeProviderProps, 'frame' | 'failed' | 'onViewError'>>,
) {
  const { thrown = [] } = params;
  const driver = fakeViewFeed();
  const real = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: params.components ?? [], surfaces: [] },
    ...(params.widthClass && { widthClass: params.widthClass }),
    ...(params.sources && { sources: params.sources }),
    ...(params.actions && { actions: params.actions }),
    ...(params.timers && { timers: params.timers }),
  });
  const { runtime, active } = spyRuntime(real);
  const provider = createElement(
    UiRuntimeProvider,
    {
      runtime,
      catalogue: params.catalogue,
      frame: params.frame ?? plainFrame(),
      failed: params.failed,
      onViewError: params.onViewError,
    },
    params.children,
  );
  const renderer = mountExpectingErrors({
    element: params.strict ? createElement(StrictMode, null, provider) : provider,
    thrown,
  });

  return {
    runtime,
    renderer,
    active,
    listening: driver.listening,
    emit: (entry: unknown) => {
      inActExpectingErrors({
        change: () => {
          driver.emit(entryEvent(entry));
        },
        thrown,
      });
    },
    text: () => rendererTextOf(renderer),
    unmount: () => {
      inActExpectingErrors({
        change: () => {
          renderer.unmount();
        },
        thrown,
      });
    },
    closeRuntime: () => {
      real.close();
    },
  };
}
