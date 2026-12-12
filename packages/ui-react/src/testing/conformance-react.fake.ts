import { createElement, Fragment, StrictMode, type ReactNode } from 'react';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { yieldTurn } from '@sheavly/ui-runtime/live/yield-turn.helper';
import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import { scriptedPort } from '@sheavly/ui-runtime/testing/conformance-interact.fake';
import { TEXT_SURFACE_ORDER } from '@sheavly/ui-runtime/text/text.constants';
import {
  renderFixture,
  fixtureRuntime,
} from '@sheavly/ui-runtime/testing/conformance-adapter.fake';
import { UiRuntimeProvider } from '../provider/provider.helper.js';
import type { ViewFrameRender } from '../provider/provider.types.js';
import { Surface } from '../surface/surface.helper.js';
import { createGestureHandles, GestureHandlesContext } from './gesture-handles.fake.js';
import { reactInteractions } from './interact-react.fake.js';
import { minimalReactCatalogue } from './minimal-react-catalogue.fake.js';
import { plainFrame } from './plain-frame.fake.js';
import { inAct, inActAsync, mountElement, rendererTextOf } from './react-render.fake.js';
import { spyRuntime } from './spy-runtime.fake.js';

/**
 * What a React UI draws for a fixture: every surface in the order the text UI writes them, each
 * through `Surface`, so a `feed` fixture goes through the whole binding. A `tree` fixture is one
 * wire tree through `resolve` alone, which no surface holds, so it is drawn with the catalogue
 * directly.
 */
function screenOf(params: {
  fixture: Fixture;
  runtime: ReturnType<typeof fixtureRuntime>;
  catalogue: Catalogue<ReactNode>;
}): ReactNode {
  const { fixture, runtime, catalogue } = params;

  if (fixture.input.kind === 'tree') {
    return createElement(Fragment, null, ...renderFixture({ fixture, catalogue, runtime }));
  }

  return createElement(
    Fragment,
    null,
    ...TEXT_SURFACE_ORDER.map((name) => createElement(Surface, { key: name, name })),
  );
}

/** The turns of the event loop a mounted UI is given to read the sources its views follow; they are finite. */
const SETTLE_TURNS = 200;

/** Waits, inside `act`, until the runtime has no source left to read, so React draws what they gave. */
async function settledIn(runtime: ReturnType<typeof fixtureRuntime>): Promise<void> {
  await inActAsync(async () => {
    for (let turn = 0; turn < SETTLE_TURNS && runtime.live().hasLive(); turn += 1) {
      await yieldTurn();
    }

    await yieldTurn();
  });
}

/**
 * The mount of a React UI for `runConformance`, with the test renderer (no DOM): a fixture's runtime
 * and `catalogue` under a `UiRuntimeProvider` with `frame` (`plainFrame()` by default, so the
 * owner of each view is text), every surface drawn, `visibleText()` the strings React rendered,
 * one for each line. The same pattern fits any React UI whose components draw host elements the
 * test renderer accepts (`<div>`, `<span>`); a UI on another renderer (Ink) swaps `mountElement`
 * for that renderer's own. An `interaction` fixture gets a scripted action port, and `interact`
 * performs a step with the handles the catalogue's components took from `useAction` and `useLocal`.
 * `strict` mounts in `StrictMode`; `observe` is told the runtime as a spy, which counts the
 * subscriptions React still holds on it.
 */
export function mountReactWith(params: {
  catalogue: Catalogue<ReactNode>;
  frame?: ViewFrameRender;
  strict?: boolean;
  observe?: (spied: { runtime: UiRuntime; active: () => number }) => void;
}): (fixture: Fixture) => Mounted {
  const { catalogue, frame = plainFrame(), strict = false, observe } = params;

  return (fixture) => {
    const scripted = fixture.input.kind === 'interaction' ? scriptedPort() : undefined;
    const handles = createGestureHandles();
    const real = fixtureRuntime({
      fixture,
      catalogue,
      ...(scripted && { actions: scripted.fake.port }),
    });
    const spied = spyRuntime(real);
    const runtime = spied.runtime;

    observe?.(spied);

    const provider = createElement(
      UiRuntimeProvider,
      { runtime, catalogue, frame },
      createElement(
        GestureHandlesContext,
        { value: handles },
        screenOf({ fixture, runtime, catalogue }),
      ),
    );
    const renderer = mountElement(strict ? createElement(StrictMode, null, provider) : provider);

    return {
      visibleText: () => rendererTextOf(renderer),
      // The components follow their sources themselves (`useLive`), so there is only to wait for them.
      ...(fixture.input.kind === 'live' && { settled: () => settledIn(runtime) }),
      ...(scripted &&
        reactInteractions({ handles, scripted, text: () => rendererTextOf(renderer) })),
      unmount: () => {
        inAct(() => {
          renderer.unmount();
        });
        runtime.close();
      },
    };
  };
}

/** The mount of the minimal React catalogue, as the suite runs it. */
export function mountReact(fixture: Fixture): Mounted {
  return mountReactWith({ catalogue: minimalReactCatalogue() })(fixture);
}
