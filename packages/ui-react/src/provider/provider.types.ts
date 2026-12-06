import type { ReactNode } from 'react';
import type { Attribution } from '@sheavly/ui-runtime/attribution/attribution.types';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';

/**
 * The frame every view is drawn in (spec §8.3): the UI's own look for "this view belongs to
 * `attribution.owner`", drawn around `children`, the view. A render function, called while the
 * view renders (not mounted as a component), so a new function on each render does not remount
 * the views; draw `attribution.label` or its parts, free of control, bidi-control and zero-width
 * characters (a web frame still isolates the label against right-to-left letters). It is the UI's
 * own code: a frame that throws fails the surface.
 */
export type ViewFrameRender = (props: {
  attribution: Attribution;
  children: ReactNode;
}) => ReactNode;

/** What `onViewError` is told when a view's component threw: whose view it was, and nothing it held. */
export type ViewErrorReport = { attribution: Attribution };

/** What the provider holds for every component below it: the runtime and how its views are drawn. */
export type UiRuntimeContextValue = {
  runtime: UiRuntime;
  catalogue: Catalogue<ReactNode>;
  /** Required: a view is never drawn without it. */
  frame: ViewFrameRender;
  /** Drawn inside the frame of a view whose component threw; nothing when absent. */
  failed?: ReactNode;
  /** Called once for each view whose component threw. It gets no error text and no wire value; if it throws, the error is rethrown afterwards. */
  onViewError?: ((report: ViewErrorReport) => void) | undefined;
};

/** What `UiRuntimeProvider` takes: the runtime, the catalogue and frame of the UI, and what to draw inside. */
export type UiRuntimeProviderProps = UiRuntimeContextValue & { children?: ReactNode };
