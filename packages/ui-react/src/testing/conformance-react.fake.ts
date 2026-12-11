import { createElement, Fragment, type ReactNode } from 'react';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { yieldTurn } from '@sheavly/ui-runtime/live/yield-turn.helper';
import { TEXT_SURFACE_ORDER } from '@sheavly/ui-runtime/text/text.constants';
import {
  renderFixture,
  fixtureRuntime,
} from '@sheavly/ui-runtime/testing/conformance-adapter.fake';
import { UiRuntimeProvider } from '../provider/provider.helper.js';
import type { ViewFrameRender } from '../provider/provider.types.js';
import { Surface } from '../surface/surface.helper.js';
import { minimalReactCatalogue } from './minimal-react-catalogue.fake.js';
import { plainFrame } from './plain-frame.fake.js';
import { inAct, inActAsync, mountElement, rendererTextOf } from './react-render.fake.js';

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
 * for that renderer's own.
 */
export function mountReactWith(params: {
  catalogue: Catalogue<ReactNode>;
  frame?: ViewFrameRender;
}): (fixture: Fixture) => Mounted {
  const { catalogue, frame = plainFrame() } = params;

  return (fixture) => {
    const runtime = fixtureRuntime({ fixture, catalogue });
    const renderer = mountElement(
      createElement(
        UiRuntimeProvider,
        { runtime, catalogue, frame },
        screenOf({ fixture, runtime, catalogue }),
      ),
    );

    return {
      visibleText: () => rendererTextOf(renderer),
      // The components follow their sources themselves (`useLive`), so there is only to wait for them.
      ...(fixture.input.kind === 'live' && { settled: () => settledIn(runtime) }),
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
