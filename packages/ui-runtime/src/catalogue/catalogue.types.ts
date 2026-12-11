import type { EXTENDED_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import type { WIDTH_CLASSES } from '@sheavly/protocol/view/view.constants';
import type {
  CoreComponentType,
  ViewComponent,
  ViewComponentOf,
} from '@sheavly/protocol/view/view.types';
import type { VIEW_SURFACES } from '@sheavly/protocol/views/views.constants';
import type { LiveReader } from '../live/live.types.js';
import type { OPTIONAL_SURFACES } from './catalogue.constants.js';

/** How wide the place a view is drawn in is: a UI maps its own measure (columns, pixels) to one. */
export type WidthClass = (typeof WIDTH_CLASSES)[number];

/** Where a view goes, by meaning. */
export type ViewSurface = (typeof VIEW_SURFACES)[number];

/** A surface a UI may leave out; `transcript` is required of every UI. */
export type OptionalSurface = (typeof OPTIONAL_SURFACES)[number];

/** A component beyond the 16 core ones: optional for a UI, reserved by name in the protocol. */
export type ExtendedComponentType = (typeof EXTENDED_COMPONENT_TYPES)[number];

/**
 * What a UI can draw beyond what every UI draws, as the runtime resolves views for it. Derived
 * from a catalogue by `capabilitiesOf`, never written by hand.
 */
export type UiCapabilities = {
  /** The extended components the catalogue registers. */
  components: ExtendedComponentType[];
  /** The surfaces besides `transcript` the UI draws; a view on any other one is placed on a surface it does. */
  surfaces: OptionalSurface[];
};

/** What a renderer may ask of the runtime besides the component it was given. */
export type RenderContext<Out> = {
  widthClass: WidthClass;
  /** Renders any resolved component with the same catalogue: a table cell, a `kv` value, a section action. */
  render(component: ViewComponent): Out;
  /**
   * The lines of the live sources the view being drawn binds to, when the caller gave a reader;
   * absent for a caller that follows none. A renderer for a bound `log` draws `snapshot(...)`'s
   * raw lines through `sgrToRuns` and nothing else, and shows what it has while the source is
   * `live`, `ended` or `failed`.
   */
  live?: LiveReader;
};

/** What a renderer is called with: the resolved component, its resolved children and the context. */
export type RenderParams<T extends CoreComponentType, Out> = {
  component: ViewComponentOf<T>;
  /**
   * The rendered children of a container (a stack's or section's children, a list's items, a
   * confirm's child), in order; empty for any other component. A function so a renderer that
   * draws a whole subtree itself (the text renderer) pays nothing for them.
   */
  children(): Out[];
  context: RenderContext<Out>;
};

/** A renderer for the core component `T`. */
export type Renderer<T extends CoreComponentType, Out> = (params: RenderParams<T, Out>) => Out;

/**
 * An extended component as a renderer meets it. The protocol reserves the names but has no schema
 * for them yet, so nothing but its `type` is known.
 */
export type ExtendedComponent<T extends ExtendedComponentType = ExtendedComponentType> = {
  type: T;
  readonly [key: string]: unknown;
};

/** A renderer for an extended component `T`. */
export type ExtendedRenderer<T extends ExtendedComponentType, Out> = (params: {
  component: ExtendedComponent<T>;
  children(): Out[];
  context: RenderContext<Out>;
}) => Out;

/**
 * What a UI implements, for one kind of output (`string`, a React node, ...): a renderer for
 * EVERY core component, so a catalogue that omits one does not compile, and optionally one for
 * each extended component, which is what it announces it can draw (`capabilitiesOf`).
 */
export type Catalogue<Out> = {
  [T in CoreComponentType]: Renderer<T, Out>;
} & {
  [T in ExtendedComponentType]?: ExtendedRenderer<T, Out>;
};
