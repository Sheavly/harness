import { actionInvocationSchema } from '@sheavly/protocol/view/view.validator';
import type { ActionPort } from './action.types.js';
import { INVALID_INPUT_MESSAGE } from './action.constants.js';
import type { DispatchCall, DispatchPlan, HeldView } from './dispatch.types.js';
import { parseHarnessCall } from './harness-actions.validator.js';

/**
 * The call a plan comes to, routed by the OWNER of the view and by nothing else. The owner is the
 * one the host stamped on the held view and the action's name is the one of its reference (a field
 * the wire schema holds to a name): the extension that is called never comes from a payload, a
 * value or what a component says. An extension's view reaches the extension, whatever its action
 * is named; a harness view reaches the closed table or nothing.
 */
export function callFor(params: {
  held: HeldView;
  plan: DispatchPlan;
  port: ActionPort;
  signal: AbortSignal;
}): DispatchCall {
  const { held, plan, port, signal } = params;
  const { owner } = held;
  const { action, values } = plan;

  if (owner.by === 'harness') {
    const call = parseHarnessCall({ name: action.name, payload: action.payload, values });

    return call
      ? { ok: true, run: () => port.harness({ call, signal }) }
      : { ok: false, reason: 'unknown_harness_action' };
  }

  // The invocation is checked against the wire's own bounds before it leaves.
  const invocation = actionInvocationSchema.safeParse({
    view: held.key,
    component: plan.component,
    ...(action.payload !== undefined && { payload: action.payload }),
    ...(values !== undefined && { values }),
  });

  return invocation.success
    ? {
        ok: true,
        run: () =>
          port.extension({
            extension: owner.extension,
            action: action.name,
            body: invocation.data,
            signal,
          }),
      }
    : { ok: false, reason: 'invalid', error: INVALID_INPUT_MESSAGE };
}
