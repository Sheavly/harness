import type { ReactNode } from 'react';
import type { Attribution } from '@sheavly/ui-runtime/attribution/attribution.types';
import type { ViewSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { ResolvedView, ViewRef } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { ViewErrorReport } from '../provider/provider.types.js';

/** What `ViewFrame` takes: one view of `useViews`, to draw inside the frame. */
export type ViewFrameProps = { view: ResolvedView };

/** What a view's error boundary takes: whose view it is, what to draw if it fails, who to tell. */
export type ViewBoundaryProps = {
  attribution: Attribution;
  /** The view's revision: a new one tries a failed view again. */
  revision: number;
  failed?: ReactNode;
  onViewError?: ((report: ViewErrorReport) => void) | undefined;
  children?: ReactNode;
};

/** Whether the view under a boundary threw, and for which revision. */
export type ViewBoundaryState = { threw: boolean; revision: number };

/** What `Surface` takes: the surface to draw. */
export type SurfaceProps = { name: ViewSurface };

/** What one view's component takes: the view, and its identity (what tells a re-render it is the same view). */
export type SurfaceViewProps = { identity: string; viewRef: ViewRef };
