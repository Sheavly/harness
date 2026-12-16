import { createElement, Fragment, StrictMode, type ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { UiRuntimeProvider } from '@sheavly/ui-react/provider/provider.helper';
import { Surface } from '@sheavly/ui-react/surface/surface.helper';
import { plainFrame } from '@sheavly/ui-react/testing/plain-frame.fake';
import { spyRuntime } from '@sheavly/ui-react/testing/spy-runtime.fake';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { yieldTurn } from '@sheavly/ui-runtime/live/yield-turn.helper';
import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import { scriptedPort } from '@sheavly/ui-runtime/testing/conformance-interact.fake';
import {
  fixtureRuntime,
  renderFixture,
} from '@sheavly/ui-runtime/testing/conformance-adapter.fake';
import { TEXT_SURFACE_ORDER } from '@sheavly/ui-runtime/text/text.constants';
import { accessibleTextOf } from './accessible-text.fake.js';
import { domInteractions } from './dom-interact.fake.js';
import type { DomMountParams } from './dom-mount.types.js';
import { recordActions } from './recording-actions.fake.js';

/** The turns of the event loop a mounted page is given to read the sources its views follow; they are finite. */
const SETTLE_TURNS = 200;

/**
 * What a page draws for a fixture: every surface in the order the text UI writes them, each through
 * `Surface`. A `tree` fixture is one wire tree through `resolve` alone, which no surface holds, so it
 * is drawn with the catalogue directly.
 */
function screenOf(params: {
  fixture: Fixture;
  runtime: UiRuntime;
  catalogue: Catalogue<ReactNode>;
}): ReactNode {
  const { fixture, runtime, catalogue } = params;
  const surfaces = TEXT_SURFACE_ORDER.map((name) => createElement(Surface, { key: name, name }));
  const drawn =
    fixture.input.kind === 'tree' ? renderFixture({ fixture, catalogue, runtime }) : surfaces;

  return createElement(Fragment, null, ...drawn);
}

/** The components whose click an interaction fixture expects the runtime to refuse as `confirm_required`. */
function gatesOf(fixture: Fixture): Set<string> {
  const steps = fixture.input.kind === 'interaction' ? fixture.input.steps : [];
  const gated = steps.filter(
    ({ do: step, expect }) => step.do === 'click' && expect.blocked === 'confirm_required',
  );

  return new Set(gated.map(({ do: step }) => step.component));
}

/** Waits, inside `act`, until the runtime has no source left to read, so React draws what they gave. */
async function settledIn(runtime: UiRuntime): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < SETTLE_TURNS && runtime.live().hasLive(); turn += 1) {
      await yieldTurn();
    }

    await yieldTurn();
  });
}

/**
 * Makes `Uint8Array` the one `TextEncoder` makes, and answers how to put the old one back. Under
 * jsdom the global is the window's own, so the bytes of a live fixture (made by Node's
 * `TextEncoder`) are not `instanceof` it, and the runtime would take them for something else and
 * drop them.
 */
function useNodeBytes(): () => void {
  const windowBytes = globalThis.Uint8Array;

  globalThis.Uint8Array = new TextEncoder().encode('').constructor as Uint8ArrayConstructor;

  return () => {
    globalThis.Uint8Array = windowBytes;
  };
}

/**
 * The mount of a web page for the three conformance suites, under jsdom: a fixture's runtime and
 * `catalogue` under a `UiRuntimeProvider` with `frame`, drawn with `react-dom` into a `<div>` of the
 * document, with every surface drawn. `visibleText()` is what a user would read of the DOM
 * (`accessibleTextOf`), `settled()` waits for the live sources, and an `interaction` fixture gets a
 * scripted action port and `interact`, which performs each step with real events on the page's own
 * controls (`domInteractions`). `strict` mounts in `StrictMode`; `observe` is told the runtime as
 * a spy. Call it in a test file that runs under jsdom (`// @vitest-environment jsdom`).
 */
export function mountDomWith(params: DomMountParams): (fixture: Fixture) => Mounted {
  const { catalogue, frame = plainFrame(), strict = false, observe } = params;

  return (fixture) => {
    // What a mount did that has to be undone, last first: on `unmount`, and if the mount throws.
    const undo: (() => void)[] = [];
    const takeDown = () => {
      while (undo.length > 0) undo.pop()?.();
    };

    try {
      if (fixture.input.kind === 'live') undo.push(useNodeBytes());

      const scripted = fixture.input.kind === 'interaction' ? scriptedPort() : undefined;
      const real = fixtureRuntime({
        fixture,
        catalogue,
        ...(scripted && { actions: scripted.fake.port }),
      });

      undo.push(() => {
        real.close();
      });

      const spied = spyRuntime(real);
      const recorder = recordActions(spied.runtime);
      const { runtime } = recorder;

      observe?.(spied);

      // The window is the last to see a `submit`: whether a handler called `preventDefault` is known by then.
      const submissions: { prevented: boolean }[] = [];
      const noteSubmission = (event: Event) => {
        submissions.push({ prevented: event.defaultPrevented });
      };

      window.addEventListener('submit', noteSubmission);
      undo.push(() => {
        window.removeEventListener('submit', noteSubmission);
      });

      const provider = createElement(
        UiRuntimeProvider,
        { runtime, catalogue, frame },
        screenOf({ fixture, runtime, catalogue }),
      );
      const container = document.body.appendChild(document.createElement('div'));

      undo.push(() => {
        container.remove();
      });

      const page = render(strict ? createElement(StrictMode, null, provider) : provider, {
        container,
      });

      undo.push(() => {
        page.unmount();
      });

      return {
        visibleText: () => accessibleTextOf(container),
        ...(fixture.input.kind === 'live' && { settled: () => settledIn(runtime) }),
        ...(scripted &&
          domInteractions({ container, recorder, scripted, submissions, gates: gatesOf(fixture) })),
        unmount: takeDown,
      };
    } catch (caughtError) {
      takeDown();

      throw caughtError;
    }
  };
}
