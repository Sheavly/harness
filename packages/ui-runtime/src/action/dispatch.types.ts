import type { ComponentId, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import type { LocalState } from '../local/local.types.js';
import type { ViewRef } from '../runtime/runtime.types.js';
import type { ActionPort, ActionState, DispatchRefusal } from './action.types.js';
import type { ViewIndex } from './view-index.types.js';

/** What a dispatch sends for a component: the action's reference and what it sends with it. */
export type ActionReference = ViewComponentOf<'button'>['action'];

/**
 * What one gesture comes to once the component is known: where its state lives (`slot`: the
 * component itself, or the one a `confirm` holds), the id the invocation names (`component`),
 * the action and its values, the names of the fields a 400 may be mapped onto, and the component
 * whose local state is forgotten once the action went through (a form, a choice).
 */
export type DispatchPlan = {
  slot: ComponentId;
  component: ComponentId;
  action: ActionReference;
  values?: Record<string, unknown>;
  fieldNames?: readonly string[];
  forgets?: ComponentId;
};

/**
 * What a gesture comes to: a plan, or a refusal. A refusal that has something to say about the
 * component (the fixed message of an invalid selection, the fixed message of each invalid field)
 * carries it, and `slot` says where it is shown.
 */
export type DispatchOutcome =
  | { ok: true; plan: DispatchPlan }
  | {
      ok: false;
      reason: DispatchRefusal;
      slot?: ComponentId;
      error?: string;
      fieldErrors?: Readonly<Record<string, string>>;
    };

/**
 * What a failed action comes to: a fixed message, and a fixed message on each field it names.
 * `unreadable` carries what was thrown when the rejection could not even be read (a proxy whose
 * trap throws): it is still a failed action, and the thrown value is handed back to be counted.
 */
export type DispatchFailure = {
  message: string;
  fieldErrors: Record<string, string>;
  unreadable?: { thrown: unknown };
};

/** A component of a held view, by the view and the component's id. */
export type ActionSlot = { view: ViewRef; id: ComponentId };

/**
 * What the dispatcher keeps for one component: what its action is doing, and the kind of component
 * that state belongs to, so a state is dropped when its id comes back as another kind.
 */
export type StoredAction = { state: ActionState; kind: string };

/**
 * The call a plan comes to for the owner of its view: something to run against the port, or a
 * refusal that nothing was sent for (`invalid`: the invocation does not fit the wire;
 * `unknown_harness_action`: a harness view named a call the closed table does not hold).
 */
export type DispatchCall =
  | { ok: true; run: () => Promise<unknown> }
  | { ok: false; reason: 'invalid' | 'unknown_harness_action'; error?: string };

/** A view the runtime holds, as the dispatcher reads it: who stamped it, its key and its index. */
export type HeldView = { owner: ViewOwner; key: string; index: ViewIndex };

/** What the dispatcher reads from its runtime and tells it. */
export type DispatcherParams = {
  /** The view held under that owner and key: the owner and key are the held view's own. */
  lookup: (ref: ViewRef) => HeldView | undefined;
  local: LocalState;
  /** The port the app gave, or `undefined`: every dispatch is then refused as `no_port`. */
  port: ActionPort | undefined;
  /** A refusal or a failure, as a count. */
  count: (kind: 'refused' | 'failed') => void;
  /**
   * A throw the dispatcher caught and did not let out: a listener that threw (`listenerErrors`), or
   * something it could not read or finish (`errors`). Only that it happened is counted.
   */
  onThrow: (params: { kind: 'errors' | 'listenerErrors'; thrown: unknown }) => void;
};
