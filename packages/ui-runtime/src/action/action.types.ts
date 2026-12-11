import type { ApprovalResponse } from '@sheavly/protocol/approval/approval.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ActionInvocation } from '@sheavly/ui/invocation/invocation.types';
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
