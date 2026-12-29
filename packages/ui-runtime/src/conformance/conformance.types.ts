import type { DispatchRefusal, PortCall } from '../action/action.types.js';
import type {
  ExtendedComponentType,
  OptionalSurface,
  WidthClass,
} from '../catalogue/catalogue.types.js';
import type { LiveEntry } from '../live/live.types.js';
import type { ViewFeedEvent } from '../runtime/runtime.types.js';

/**
 * What a fixture gives a UI to draw. `live`: a `feed` whose views bind logs to nodes, with what
 * those nodes give (`sources`), for a UI that follows them (`runLiveConformance`). `feed`: the events of a views channel, delivered to a runtime
 * in order (the snapshot first, if any), so patches, stale revisions and surfaces are exercised
 * through the fold (a view holding a component of an unknown type is kept by it and degraded by
 * `resolve`). `tree`: one wire component through `resolve` alone, which is where a component the
 * fold would refuse (a hostile value, a component only a core one may stand beside) reaches a UI.
 */
export type FixtureInput =
  | { kind: 'feed'; events: ViewFeedEvent[] }
  | { kind: 'tree'; root: unknown }
  | { kind: 'live'; events: ViewFeedEvent[]; sources: LiveFixtureSource[] }
  | { kind: 'interaction'; events: ViewFeedEvent[]; steps: InteractionStep[] };

/**
 * One thing a user does to a component of the fixture's one view, by the component's id (`component`):
 * press a button, type into a field of a form, submit it, pick options of a choice, confirm a
 * `confirm`, turn a table's page, sort a table by a column.
 */
export type Interaction =
  | { do: 'click'; component: string }
  | { do: 'fill'; component: string; field: string; value: unknown }
  | { do: 'submit'; component: string }
  | { do: 'choose'; component: string; values: string[] }
  | { do: 'confirm'; component: string; values?: string[] }
  | { do: 'page'; component: string; direction: 'next' | 'prev' }
  | { do: 'sort'; component: string; key: string };

/** What the extension answers an action with: it went through (`ok`), or was refused with a status. */
export type InteractionAnswer = 'ok' | { status: number; message?: string };

/**
 * What a step must come to. `sent`: exactly the call that reached the port (nothing reached it when
 * absent). `blocked`: the UI refused to send, with the runtime's reason. `fieldErrors` and `error`:
 * what the component shows afterwards, the fixed messages (none when absent).
 */
export type StepExpectation = {
  sent?: PortCall;
  blocked?: DispatchRefusal;
  fieldErrors?: Record<string, string>;
  error?: string;
};

/** One step of an interaction fixture: what the user does, what the extension answers, what must follow. */
export type InteractionStep = {
  do: Interaction;
  answer?: InteractionAnswer;
  expect: StepExpectation;
};

/** What a UI reports of a step it performed: why it sent nothing, and what the component shows. */
export type StepOutcome = {
  refused?: DispatchRefusal;
  fieldErrors: Record<string, string>;
  error?: string;
};

/** One chunk of a node's output: text, or raw bytes where the fixture cuts a character in two. */
export type LiveFixtureChunk = { text: string } | { bytes: number[] };

/**
 * What a node gives a UI in a `live` fixture, by node id. A command's `chunks` arrive in order and
 * the source then ends, or fails (`finish: 'fail'`); an extension node's `entries` arrive in order
 * and it ends; a stream's `frames` arrive in order and it ends. A UI follows the sources its views
 * bind to, and shows the lines; a UI that does not draw media shows what a media component
 * degrades to, whatever frames its stream gives.
 */
export type LiveFixtureSource =
  | { kind: 'node-output'; node: string; chunks: LiveFixtureChunk[]; finish?: 'fail' }
  | { kind: 'node-entries'; node: string; entries: LiveEntry[] }
  | { kind: 'frames'; stream: string; frames: LiveFixtureFrame[] };

/**
 * One frame of a stream in a `live` fixture: the header fields a stream gives and the payload as
 * numbers (a fixture is JSON). The stream's name is the source's, and `at` is the fixture's own.
 */
export type LiveFixtureFrame = {
  seq: number;
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  bytes: number[];
};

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
 * absent): its `surfaces` and its extended `components`, of which a UI announces those it has a
 * renderer for and the fixture grants (none when absent, so a fixture that does not say draws what
 * a UI that announces no extended component draws). It draws in `widthClass` (`medium` when absent).
 */
export type Fixture = {
  /** `<group>/<case>`, unique. */
  name: string;
  /** The `CATALOGUE` entries (component types) and rules (`surface/status`, `patch/replace`) it exercises. */
  covers: string[];
  capabilities?: { surfaces: OptionalSurface[]; components?: ExtendedComponentType[] };
  widthClass?: WidthClass;
  input: FixtureInput;
  expect: FixtureExpectation;
};

/** What a UI's adapter shows for a fixture. */
export type Mounted = {
  /** Everything the user can see or hear of it, as text. */
  visibleText(): string;
  /**
   * A UI that follows live sources resolves this once what the fixture's nodes gave has been read
   * and drawn; `runLiveConformance` waits for it before it asks `visibleText()`. Other UIs omit it.
   */
  settled?(): Promise<void>;
  /**
   * A UI that takes the gestures of an interaction fixture (`runInteractionConformance`) performs
   * one and reports what it came to; `answer` is what the extension answers if the step sends.
   */
  interact?: (params: { step: Interaction; answer?: InteractionAnswer }) => Promise<StepOutcome>;
  /** Every call that reached the UI's action port so far, in order. */
  sent?: () => PortCall[];
  unmount(): void;
};

/** How a fixture went: the things it expected that were not so, in words that name no value of the UI. */
export type ConformanceResult = {
  name: string;
  problems: string[];
};
