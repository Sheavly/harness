import { Component, type ReactNode } from 'react';
import type { ViewBoundaryProps, ViewBoundaryState } from './surface.types.js';

/**
 * Keeps one view's failure to that view: a component of the catalogue that throws (wire content
 * is hostile by design, spec §12) leaves its place empty, or drawing `failed`, and tells
 * `onViewError` whose view it was. The error is not passed on: its text may hold what the view
 * carried. It is a class because React has no other error boundary, so it is a service file.
 * The frame is drawn outside it, so a failed view keeps its attribution. A new `revision` of the
 * view tries it again, without remounting a view that did not fail (its components keep state).
 * An `onViewError` that throws does not take the surface down: its error is rethrown afterwards.
 */
export class ViewBoundary extends Component<ViewBoundaryProps, ViewBoundaryState> {
  override state: ViewBoundaryState = { threw: false, revision: this.props.revision };

  static getDerivedStateFromProps(
    props: ViewBoundaryProps,
    state: ViewBoundaryState,
  ): ViewBoundaryState | null {
    return props.revision === state.revision ? null : { threw: false, revision: props.revision };
  }

  static getDerivedStateFromError(): Pick<ViewBoundaryState, 'threw'> {
    return { threw: true };
  }

  override componentDidCatch(): void {
    try {
      this.props.onViewError?.({ attribution: this.props.attribution });
    } catch (caughtError) {
      // An app callback that throws must not unmount every view: its error is rethrown on its own,
      // after this render, so it still reaches the app's global error handler (a report, not a swallow).
      queueMicrotask(() => {
        throw caughtError;
      });
    }
  }

  override render(): ReactNode {
    if (this.state.threw) return this.props.failed ?? null;

    return this.props.children;
  }
}
