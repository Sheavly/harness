import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import type { DispatchResult } from '../action/action.types.js';
import type {
  Interaction,
  InteractionAnswer,
  Mounted,
  StepOutcome,
} from '../conformance/conformance.types.js';
import type { UiRuntime, ViewRef } from '../runtime/runtime.types.js';
import { TEXT_SURFACE_ORDER } from '../text/text.constants.js';
import { fakeActionPort, refusal } from './action-port.fake.js';
import type { ScriptedPort } from './action-port.types.js';

/** A fake port an interaction fixture's steps script: `ok` unless the step says another answer. */
export function scriptedPort(): ScriptedPort {
  let current: InteractionAnswer | undefined;
  const fake = fakeActionPort({
    answer: () =>
      current === undefined || current === 'ok'
        ? Promise.resolve({})
        : Promise.reject(refusal(current)),
  });

  return {
    fake,
    answerWith: (answer) => {
      current = answer;
    },
  };
}

/** The one view an interaction fixture holds, by the owner and key the runtime stamped. */
function heldView(runtime: UiRuntime): ViewRef | undefined {
  const [view] = TEXT_SURFACE_ORDER.flatMap((surface) => runtime.views(surface));

  return view && { owner: view.owner, key: view.key };
}

/** Performs one gesture through the runtime the way an interactive UI would; a fill answers nothing. */
function perform(params: {
  runtime: UiRuntime;
  view: ViewRef;
  step: Interaction;
}): Promise<DispatchResult | undefined> {
  const { runtime, view, step } = params;
  const actions = runtime.actions();
  const at = { view, id: componentIdSchema.parse(step.component) };

  switch (step.do) {
    case 'click':
    case 'submit':
      return actions.dispatch(at);
    case 'fill':
      runtime.local().fill({ ...at, field: step.field, value: step.value });

      return Promise.resolve(undefined);
    case 'choose':
      return actions.dispatch({ ...at, selected: step.values });
    case 'confirm':
      return actions.confirm({ ...at, ...(step.values && { selected: step.values }) });
    case 'page':
      return actions.dispatch({ ...at, page: step.direction });
    case 'sort':
      return actions.dispatch({ ...at, sortBy: step.key });
  }
}

/**
 * The `interact` and `sent` of a mount that draws through a runtime: each step is performed with
 * `runtime.actions()` and `runtime.local()` (a text UI has no gestures of its own), and says why
 * nothing was sent and what the component shows. An adapter with its own input wires the same two
 * methods to its own events.
 */
export function interactionsOf(params: {
  runtime: UiRuntime;
  scripted: ScriptedPort;
}): Pick<Mounted, 'interact' | 'sent'> {
  const { runtime, scripted } = params;

  return {
    interact: async ({ step, answer }) => {
      const view = heldView(runtime);

      // A view the runtime did not hold has no component to act on: nothing was sent.
      if (view === undefined) return { refused: 'unknown_component', fieldErrors: {} };

      scripted.answerWith(answer);

      const result = await perform({ runtime, view, step });
      const state = runtime.actions().state({
        view,
        id: componentIdSchema.parse(step.component),
      });
      const outcome: StepOutcome = {
        ...(result && !result.sent && { refused: result.reason }),
        fieldErrors: { ...state.fieldErrors },
        ...(state.error !== undefined && { error: state.error }),
      };

      return outcome;
    },
    sent: () => [...scripted.fake.sent],
  };
}
