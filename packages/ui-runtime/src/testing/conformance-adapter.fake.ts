import type { ActionPort } from '../action/action.types.js';
import type { Catalogue, WidthClass } from '../catalogue/catalogue.types.js';
import { capabilitiesOf } from '../catalogue/catalogue.utils.js';
import type { Fixture } from '../conformance/conformance.types.js';
import { renderTree } from '../render/render.utils.js';
import { createUiRuntime } from '../runtime/runtime.helper.js';
import type { UiRuntime, ViewFeedEvent } from '../runtime/runtime.types.js';
import { TEXT_SURFACE_ORDER } from '../text/text.constants.js';
import { fixturePort } from './conformance-live-port.fake.js';
import { replayFeed } from './view-feed.fake.js';

/**
 * The runtime a UI's adapter draws a fixture from: the fixture's events fed to a runtime that
 * announces what the UI's catalogue registers and the surfaces the fixture says the UI draws, in
 * the fixture's width class (`widthClass` overrides it, for a deliberately broken adapter).
 * Overrides are never registered in a conformance run. A `live` fixture's runtime also has a port
 * that serves the fixture's sources; following them is the adapter's (`followBoundLogs`). An
 * `interaction` fixture's actions go through `actions`, the port the adapter gives.
 */
export function fixtureRuntime<Out>(params: {
  fixture: Fixture;
  catalogue: Catalogue<Out>;
  widthClass?: WidthClass;
  actions?: ActionPort;
}): UiRuntime {
  const { fixture, catalogue, widthClass = fixture.widthClass, actions } = params;
  const events: ViewFeedEvent[] = fixture.input.kind === 'tree' ? [] : fixture.input.events;

  const announced = capabilitiesOf({ catalogue, surfaces: fixture.capabilities?.surfaces ?? [] });
  const granted = fixture.capabilities?.components ?? [];

  return createUiRuntime({
    feed: replayFeed(events),
    capabilities: {
      ...announced,
      components: announced.components.filter((type) => granted.includes(type)),
    },
    ...(widthClass && { widthClass }),
    ...(fixture.input.kind === 'live' && { sources: fixturePort(fixture.input.sources) }),
    ...(actions && { actions }),
  });
}

/**
 * What a fixture draws with a catalogue, one output for each thing on screen: the resolved tree
 * of a `tree` fixture, or each view the runtime places, the transcript first. A UI frames and
 * lays these out as it likes; the fixtures expect only what they say.
 */
export function renderFixture<Out>(params: {
  fixture: Fixture;
  catalogue: Catalogue<Out>;
  runtime: UiRuntime;
}): Out[] {
  const { fixture, catalogue, runtime } = params;
  const widthClass = runtime.widthClass();

  if (fixture.input.kind === 'tree') {
    return [renderTree({ catalogue, root: runtime.resolve(fixture.input.root), widthClass })];
  }

  return TEXT_SURFACE_ORDER.flatMap((surface) =>
    runtime.views(surface).map((view) => renderTree({ catalogue, root: view.root, widthClass })),
  );
}
