import type { ApprovalResponse } from '@sheavly/protocol/approval/approval.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type { ActionInvocation } from '@sheavly/ui/invocation/invocation.types';
import type { ViewRef } from '../runtime/runtime.types.js';
import type { HARNESS_ACTIONS } from './harness-actions.constants.js';

/** The name of one action of the closed harness table. */
export type HarnessActionName = (typeof HARNESS_ACTIONS)[number];

/**
 * One call of the closed harness table, with its arguments checked: what a port turns into the
 * client's typed call (answer an approval, cancel a node, message a node, stop the prompt).
 * Adding a name to the table without a case here fails to typecheck.
 */
export type HarnessCall =
  | { name: 'answer-approval'; approval: string; response: ApprovalResponse }
  | { name: 'cancel-node'; node: NodeId }
  | { name: 'message-node'; node: NodeId; text: string }
  | { name: 'stop' };

/**
 * What a form comes to when it is submitted: the `values` to send (the fields that were given, by
 * field name), or the fixed message of the constraint language for each field that breaks one, in
 * which case nothing is sent.
 */
export type FormSubmission =
  | { ok: true; values: Record<string, unknown> }
  | { ok: false; fieldErrors: Readonly<Record<string, string>> };

/**
 * What a choice comes to when it is sent: the `values` (`{ selected: [...] }`), or the fixed message
 * of the constraint language for the first rule the selection breaks.
 */
export type ChoiceSelection =
  { ok: true; values: Record<string, string[]> } | { ok: false; message: string };

/**
 * What a UI asks the runtime to send: the component by view and id, and for the gestures that need
 * more, `selected` for a choice (what the local state holds when absent), `page` for a table's
 * paging and `sortBy` for a table that sorts through its `sortAction`. A form is sent with what
 * the local state holds, so a UI writes the fields with `runtime.local()` first.
 */
export type ActionRequest = {
  view: ViewRef;
  id: ComponentId;
  selected?: readonly string[];
  page?: 'next' | 'prev';
  sortBy?: string;
};

/**
 * Why nothing was sent. `unknown_component`: the view or the id is not held. `not_interactive`: the
 * component is not one a user acts on this way. `confirm_required`: the component is held by a
 * `confirm`, is one, or is a dangerous button outside one: it is sent by `confirm()` only.
 * `pending`: its action is in flight. `busy`: too many actions are in flight. `no_port`: the app
 * wired no port. `invalid`: the form, the selection or the invocation is not valid, and the
 * component's state says why. `unknown_harness_action`: a harness view named something outside
 * the closed table, or with arguments the table's entry does not take. `closed`: the runtime is
 * closed.
 */
export type DispatchRefusal =
  | 'unknown_component'
  | 'not_interactive'
  | 'confirm_required'
  | 'pending'
  | 'busy'
  | 'no_port'
  | 'invalid'
  | 'unknown_harness_action'
  | 'closed';

/**
 * What a dispatch comes to; it never rejects. `error` is one of the fixed messages (`invalid
 * input`, `action not available`, `action failed`), never the server's own text.
 */
export type DispatchResult =
  | { sent: true; outcome: 'ok' }
  | { sent: true; outcome: 'failed'; error: string }
  | { sent: false; reason: DispatchRefusal };

/**
 * What a component's action is doing, for a UI to draw: `pending` while it is in flight (the UI
 * disables the component), `error` after it failed or was refused locally, with the fixed
 * message in `error` and the fixed message of each field in `fieldErrors`, else `idle`. The same
 * object until it changes, so it is a store snapshot. A `confirm` has the state of the component
 * it holds.
 */
export type ActionState = {
  status: 'idle' | 'pending' | 'error';
  error?: string;
  fieldErrors: Readonly<Record<string, string>>;
};

/** The actions of one runtime: what a UI sends through and reads the state of. */
export type ViewActions = {
  /**
   * Sends the action of a button, a form, a choice or a table's paging or sort. A component a
   * `confirm` holds, a `confirm`, and a dangerous button outside one are refused as
   * `confirm_required`: they are sent by `confirm`.
   */
  dispatch(request: ActionRequest): Promise<DispatchResult>;
  /**
   * The confirming gesture of the `confirm` named by `request.id`: sends the action of the
   * component it holds, once. Each send needs its own `confirm`.
   */
  confirm(request: ActionRequest): Promise<DispatchResult>;
  /** What the component's action is doing now; `idle` while nothing. */
  state(params: { view: ViewRef; id: ComponentId }): ActionState;
  /** Calls `listener` when `state` changes for the component; returns the unsubscribe. */
  subscribe(params: { view: ViewRef; id: ComponentId; listener: () => void }): () => void;
};

/**
 * What reached a port: an extension's action with the one invocation it was sent, or a call of the
 * closed harness table. It is what a test of an adapter reads back to see exactly what was sent.
 */
export type PortCall =
  | { by: 'extension'; extension: string; action: string; body: ActionInvocation }
  | { by: 'harness'; call: HarnessCall };

/**
 * What a UI wires from its transport (the client's extension and harness calls, a test); this
 * package never imports the client. Each method resolves with the opaque answer and rejects on
 * failure; a rejection that carries a numeric `status` and a text `message` (what the client's
 * `RefusedError` is) is read for its status. The package has no timers: the port owns any
 * deadline, and `signal` aborts when the runtime closes, when the port must stop and release what
 * it holds. The spec's positional sketch is one params object here, like every function of this
 * repository.
 */
export type ActionPort = {
  /** Calls action `action` of extension `extension` with `body`, the one generic invocation. */
  extension(params: {
    extension: string;
    action: string;
    body: ActionInvocation;
    signal: AbortSignal;
  }): Promise<unknown>;
  /** Performs one call of the closed harness table. */
  harness(params: { call: HarnessCall; signal: AbortSignal }): Promise<unknown>;
};
