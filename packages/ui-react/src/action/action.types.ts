import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type {
  ActionRequest,
  ActionState,
  DispatchResult,
} from '@sheavly/ui-runtime/action/action.types';

/** What `useAction` acts for: the id of the component, which is the authored one inside its view. */
export type UseActionParams = { id: ComponentId };

/**
 * What a gesture adds to the component's action: the `selected` values of a choice (the local
 * state's when absent), a table's `page`, or the column a table sorts by through its action. The
 * view and the component are never part of it: the hook names them.
 */
export type ActionGesture = Omit<ActionRequest, 'view' | 'id'>;

/**
 * What a component gets to draw and act with. `state` is what its action is doing (`pending`: draw
 * it disabled; `error` with the fixed message and the fixed message of each field). `dispatch`
 * sends the action of a button, a form, a choice or a table's paging or sort; `confirm` is the
 * confirming gesture of a `confirm`. Neither rejects: they answer what the runtime did.
 */
export type ActionHandle = {
  state: ActionState;
  dispatch: (gesture?: ActionGesture) => Promise<DispatchResult>;
  confirm: (gesture?: ActionGesture) => Promise<DispatchResult>;
};
