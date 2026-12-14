import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type { LocalResult, LocalSnapshot } from '@sheavly/ui-runtime/local/local.types';

/** What `useLocal` keeps for: the id of the component, which is the authored one inside its view. */
export type UseLocalParams = { id: ComponentId };

/**
 * What a component changes in its own local state, bound to the view it is drawn in. Each answers
 * what the runtime did and never throws: a refusal (`wrong_kind`, `unknown_field`, `invalid_value`,
 * `pending` while its action is in flight) changed nothing. Only the writer that fits the
 * component's kind does anything: a form fills and resets, a choice selects, a section opens, a
 * table sorts.
 */
export type LocalWriters = {
  /** Sets what the user typed into a field of a form; it stays until `reset`, whatever the form's default becomes. */
  fill: (params: { field: string; value: unknown }) => LocalResult;
  /** Sets what the user picked in a choice: option values. */
  select: (values: readonly string[]) => LocalResult;
  /** Opens or closes a collapsible section. */
  setOpen: (open: boolean) => LocalResult;
  /** Sorts a table that sorts here by a sortable column: again by the same one reverses it. */
  sortBy: (by: string) => LocalResult;
  /** Forgets what the user changed in the component and shows what the view says again. */
  reset: () => LocalResult;
};

/**
 * What a component gets to draw and change: `local` is what the runtime holds for it (`none` while
 * the component holds no local state), and the writers change it.
 */
export type LocalHandle = LocalWriters & { local: LocalSnapshot };
