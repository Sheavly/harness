import type { DispatchResult } from '@sheavly/ui-runtime/action/action.types';
import type {
  Interaction,
  Mounted,
  StepOutcome,
} from '@sheavly/ui-runtime/conformance/conformance.types';
import type { ScriptedPort } from '@sheavly/ui-runtime/testing/action-port.types';
import { shownStateOf } from './drawn-state.fake.js';
import type { GestureHandles, Gestures } from './gesture-handles.types.js';
import { inActAsync } from './react-render.fake.js';

/** One gesture performed with the handles the hooks gave the component; a fill answers nothing. */
async function perform(params: {
  gestures: Gestures;
  step: Interaction;
}): Promise<DispatchResult | undefined> {
  const { action, local } = params.gestures;
  const { step } = params;

  switch (step.do) {
    case 'click':
    case 'submit':
      return action.dispatch();
    case 'fill':
      local.fill({ field: step.field, value: step.value });

      return undefined;
    case 'choose':
      return action.dispatch({ selected: step.values });
    case 'confirm':
      return action.confirm(step.values && { selected: step.values });
    case 'page':
      return action.dispatch({ page: step.direction });
    case 'sort':
      return action.dispatch({ sortBy: step.key });
  }
}

/** What a step came to: why nothing was sent, and the fixed messages the component drew. */
function outcomeOf(params: {
  result: DispatchResult | undefined;
  shown: ReturnType<typeof shownStateOf>;
}): StepOutcome {
  const { result, shown } = params;
  const outcome: StepOutcome = { fieldErrors: shown.fieldErrors };

  if (result && !result.sent) outcome.refused = result.reason;

  if (shown.error !== undefined) outcome.error = shown.error;

  return outcome;
}

/**
 * The `interact` and `sent` of a React mount: a step is performed inside `act` with the handles
 * `useAction` and `useLocal` gave the component the step names, and says why nothing was sent and
 * what the component drew for its error and its fields once React rendered it (read back from the
 * mount's text, not from the hook's handle, so a component that does not draw them shows none). A
 * component the catalogue drew without the hooks has no handles, which the suite reads as a UI
 * that takes no gestures there.
 */
export function reactInteractions(params: {
  handles: GestureHandles;
  scripted: ScriptedPort;
  text: () => string;
}): Pick<Mounted, 'interact' | 'sent'> {
  const { handles, scripted, text } = params;

  return {
    interact: async ({ step, answer }) => {
      const gestures = handles.of({ id: step.component });

      if (gestures === undefined) return { refused: 'unknown_component', fieldErrors: {} };

      scripted.answerWith(answer);

      const done: { result?: DispatchResult | undefined } = {};

      await inActAsync(async () => {
        done.result = await perform({ gestures, step });
      });

      return outcomeOf({
        result: done.result,
        shown: shownStateOf({ id: step.component, text: text() }),
      });
    },
    sent: () => [...scripted.fake.sent],
  };
}
