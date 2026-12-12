import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type { ViewRef } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { ActionHandle } from '../action/action.types.js';
import type { LocalHandle } from '../local/local.types.js';

/** What the hooks give a component: how to act, and what it holds. */
export type Gestures = { action: ActionHandle; local: LocalHandle };

/**
 * The hooks' latest handles of the components drawn, by view and component id: what a mount's
 * `interact` performs a gesture with, so a conformance step goes through `useAction` and
 * `useLocal` as a user's click would, and not around them. Two views may each hold a component
 * with the same id, so a handle is registered under its view too.
 */
export type GestureHandles = {
  register(params: { view: ViewRef; id: ComponentId; gestures: Gestures }): () => void;
  /**
   * The handles of the component with this id: in the view named, or, with no view named, in the
   * one view that has such a component. Throws when no view is named and more than one has it, so
   * a step never acts on whichever registered last.
   */
  of(params: { id: string; view?: ViewRef }): Gestures | undefined;
};
