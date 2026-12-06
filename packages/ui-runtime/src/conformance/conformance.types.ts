import type { OptionalSurface, WidthClass } from '../catalogue/catalogue.types.js';
import type { ViewFeedEvent } from '../runtime/runtime.types.js';

/**
 * What a fixture gives a UI to draw. `feed`: the events of a views channel, delivered to a runtime
 * in order (the snapshot first, if any), so patches, stale revisions and surfaces are exercised
 * through the fold (a view holding a component of an unknown type is kept by it and degraded by
 * `resolve`). `tree`: one wire component through `resolve` alone, which is where a component the
 * fold would refuse (a hostile value, a component only a core one may stand beside) reaches a UI.
 */
export type FixtureInput =
  { kind: 'feed'; events: ViewFeedEvent[] } | { kind: 'tree'; root: unknown };

/** What a UI must show, as strings of what it draws; whitespace is normalised on both sides. */
export type FixtureExpectation = {
  /** Each must be visible: labels, values, link destinations. */
  text: string[];
  /** None may be visible: what an unknown container held, a raw escape character. */
  absent?: string[];
  /** Each must be visible, and in this order. */
  order?: string[];
};

/**
 * One conformance case, as data a UI of any language can run (it is also exported as JSON). The
 * UI announces only what `capabilities` says (core components and the `transcript` surface when
 * absent) and draws in `widthClass` (`medium` when absent).
 */
export type Fixture = {
  /** `<group>/<case>`, unique. */
  name: string;
  /** The `CATALOGUE` entries (component types) and rules (`surface/status`, `patch/replace`) it exercises. */
  covers: string[];
  capabilities?: { surfaces: OptionalSurface[] };
  widthClass?: WidthClass;
  input: FixtureInput;
  expect: FixtureExpectation;
};

/** What a UI's adapter shows for a fixture. */
export type Mounted = {
  /** Everything the user can see or hear of it, as text. */
  visibleText(): string;
  unmount(): void;
};

/** How a fixture went: the things it expected that were not so, in words that name no value of the UI. */
export type ConformanceResult = {
  name: string;
  problems: string[];
};
