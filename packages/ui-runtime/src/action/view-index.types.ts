import type { ComponentId, ViewComponent } from '@sheavly/protocol/view/view.types';

/**
 * One component of a view a dispatch can name by id. `component` is the one the UI draws (the
 * resolved one, the width class applied). `authoredId` is the id the invocation names: the id of
 * the component the writer authored, which differs from `id` when the component stands in for an
 * opaque one that has an id of its own. `gatedBy` is the id of the `confirm` that holds it, so it
 * is sent only by confirming.
 */
export type IndexedTarget = {
  component: ViewComponent;
  authoredId: ComponentId;
  gatedBy?: ComponentId;
};

/**
 * The components of one resolved view that have an id, by id, and which of them a user can use,
 * in the order they are drawn. A component the resolved tree does not hold is not here, so a
 * child the fallback algorithm hid can never be dispatched.
 */
export type ViewIndex = {
  targets: ReadonlyMap<string, IndexedTarget>;
  /** The ids a user acts on directly, in document order: a confirm's child is reached through its confirm. */
  interactiveIds: readonly string[];
};
