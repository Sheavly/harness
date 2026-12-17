import { act } from '@testing-library/react';
import { within } from '@testing-library/dom';
import { userEvent, type UserEvent } from '@testing-library/user-event';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import type {
  Interaction,
  Mounted,
  StepOutcome,
} from '@sheavly/ui-runtime/conformance/conformance.types';
import type { LocalResult } from '@sheavly/ui-runtime/local/local.types';
import type { ViewRef } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { ScriptedPort } from '@sheavly/ui-runtime/testing/action-port.types';
import { TEXT_SURFACE_ORDER } from '@sheavly/ui-runtime/text/text.constants';
import type { ActionRecorder } from './dom-mount.types.js';

/** The element a step names, by the `data-component` hook; more than one is a fixture the mount cannot read. */
function componentElement(params: { container: HTMLElement; id: string }): HTMLElement | undefined {
  const named = [...params.container.querySelectorAll<HTMLElement>('[data-component]')].filter(
    (element) => element.dataset.component === params.id,
  );

  if (named.length > 1) throw new Error(`the component ${params.id} is drawn more than once`);

  return named[0];
}

/** The control a plain click on a component presses: the component itself when it is a button, else its own `data-press` child. */
function pressableOf(element: HTMLElement): HTMLElement | undefined {
  if (element.matches('button')) return element;

  return element.querySelector<HTMLElement>(':scope > [data-press]') ?? undefined;
}

/**
 * Whether `element` is a `confirm` gate: it has a `data-confirm` control and nothing a plain click
 * presses. A click on its own id has no control (the one a user presses is the confirm button), so
 * the one step that clicks it (`interaction/confirm-blocks-until-confirmed`, expecting
 * `confirm_required`) is sent through the runtime. Any other component with nothing to press is a
 * component that lacks its hook, and a click on it is an error.
 */
function isConfirmGate(element: HTMLElement): boolean {
  return pressableOf(element) === undefined && element.querySelector('[data-confirm]') !== null;
}

/** The one control of a component, by the hook a probe or a real component carries. */
function control(params: { element: HTMLElement; selector: string; wanted: string }): HTMLElement {
  const found = params.element.querySelector<HTMLElement>(params.selector);

  if (found === null) throw new Error(`no ${params.wanted} in the component`);

  return found;
}

/** The control that carries `hook` with `value`, among those of `element`. */
function byHook(params: { element: HTMLElement; hook: string; value: string }): HTMLElement {
  const { element, hook, value } = params;
  const hooked = [...element.querySelectorAll<HTMLElement>(`[${hook}]`)];
  const found = hooked.find((one) => one.getAttribute(hook) === value);

  if (found === undefined) throw new Error(`no control with ${hook}="${value}" in the component`);

  return found;
}

/**
 * Sets each option of a choice to what the step wants, with the clicks a user would make: what is
 * wanted is clicked first (picking a radio puts down the one that was picked, as a browser does),
 * then a checkbox that is picked and not wanted is clicked. One thing has no gesture, and the mount
 * does it as a user could not. A group of radios asked for NOTHING picked cannot be emptied by any
 * click, and a user never needs to: a single choice has a least of one, so nobody legitimately puts
 * a pick down. The shared kit's step `choose size []` is an artefact of the kit (after a send that
 * went through the runtime has already forgotten the pick, and after one the extension refused the
 * pick stays), so the mount clears the runtime's local selection for the component (the write a
 * reset or a patch makes in the page), and the caller then presses the component's real `Send`
 * button, so the refusal and its message are still the component's own. Only an empty selection of
 * a group made of radios gets this; a checkbox group, and every selection with something in it, is
 * clicked. What the clicks cannot do still throws: two radios of one group picked together, and a
 * radio left picked that the step does not want. A click a catalogue ignores is not an error here:
 * the step goes on and the fixture fails by name.
 */
async function chooseOptions(params: {
  element: HTMLElement;
  values: readonly string[];
  user: UserEvent;
  clearSelection: () => LocalResult;
}): Promise<void> {
  const { element, values, user, clearSelection } = params;
  const options = [...element.querySelectorAll<HTMLInputElement>('input[data-option]')];
  const radiosOnly = options.length > 0 && options.every(({ type }) => type === 'radio');

  if (values.length === 0 && radiosOnly) {
    await act(async () => {
      const cleared = clearSelection();

      if (!cleared.ok) {
        throw new Error(`the runtime would not clear the selection: ${cleared.reason}`);
      }
    });

    return;
  }

  await clickOptions({ options, values, user });
}

/** Clicks the options of a choice until they are what `values` says, as far as clicks can take them. */
async function clickOptions(params: {
  options: readonly HTMLInputElement[];
  values: readonly string[];
  user: UserEvent;
}): Promise<void> {
  const { options, values, user } = params;
  const wants = (option: HTMLInputElement) => values.includes(option.dataset.option ?? '');
  const unreachable = new Error('a radio group cannot hold that selection by a gesture');

  // Two radios of one group are never picked together, whatever a user does.
  if (options.some(({ type }) => type === 'radio') && values.length > 1) throw unreachable;

  // What is wanted is clicked first: picking a radio un-picks the one that was, as in a browser.
  for (const option of options) {
    if (wants(option) && !option.checked) await user.click(option);
  }

  for (const option of options) {
    // A radio still picked that is not wanted has no gesture to put it down. One that is wanted and
    // not picked is a click the catalogue ignored: the step goes on, and the fixture fails by name.
    if (option.type === 'radio') {
      if (option.checked && !wants(option)) throw unreachable;
    } else if (option.checked !== wants(option)) {
      await user.click(option);
    }
  }
}

/** Types `value` into the field of a form: the field is emptied, then typed into, as a user does. */
async function typeInto(params: {
  element: HTMLElement;
  field: string;
  value: unknown;
  user: UserEvent;
}): Promise<void> {
  const { element, field, value, user } = params;
  const input = byHook({ element, hook: 'data-field', value: field });

  await user.clear(input);
  await user.type(input, String(value));
}

/** Performs one step with the events a user's hands would make, on the controls of the component. */
async function perform(params: {
  element: HTMLElement;
  step: Interaction;
  user: UserEvent;
  clearSelection: () => LocalResult;
}): Promise<void> {
  const { element, step, user, clearSelection } = params;

  switch (step.do) {
    case 'click': {
      const pressable = pressableOf(element);

      if (pressable === undefined) throw new Error('no data-press control in the component');

      return user.click(pressable);
    }

    case 'submit': {
      // The two ways a user submits: Enter in a text field, else the submit button.
      const typing = element.querySelector<HTMLInputElement>(
        'input[type=text], input[type=number]',
      );

      if (typing === null) {
        return user.click(
          control({ element, selector: 'button[type=submit]', wanted: 'submit button' }),
        );
      }

      await user.click(typing);

      return user.keyboard('{Enter}');
    }

    case 'fill':
      return typeInto({ element, field: step.field, value: step.value, user });
    case 'choose':
      await chooseOptions({ element, values: step.values, user, clearSelection });

      return user.click(within(element).getByRole('button'));
    case 'confirm':
      if (step.values) throw new Error('the DOM mount cannot choose inside a confirm');

      return user.click(control({ element, selector: '[data-confirm]', wanted: 'confirm button' }));
    case 'page':
      return user.click(byHook({ element, hook: 'data-page', value: step.direction }));
    case 'sort':
      return user.click(byHook({ element, hook: 'data-sort', value: step.key }));
  }
}

/** What the component drew for its error and its fields, read from the DOM and nowhere else. */
function shownBy(element: HTMLElement): Pick<StepOutcome, 'error' | 'fieldErrors'> {
  const error = within(element).queryByRole('alert')?.textContent ?? undefined;
  const fields = [...element.querySelectorAll<HTMLElement>('[data-field-error]')].map(
    (one) => [one.dataset.fieldError ?? '', one.textContent ?? ''] as const,
  );

  return { ...(error !== undefined && { error }), fieldErrors: Object.fromEntries(fields) };
}

/** The one view an interaction fixture holds, by the owner and key the runtime stamped. */
function heldView(recorder: ActionRecorder): ViewRef | undefined {
  const [view] = TEXT_SURFACE_ORDER.flatMap((surface) => recorder.runtime.views(surface));

  return view && { owner: view.owner, key: view.key };
}

/**
 * The `interact` and `sent` of a DOM mount. A step is performed with `user-event` on the controls
 * of the component it names (found by `data-component`), inside the page, so what reaches the
 * action port is what the page's own handlers sent. Why a step sent nothing comes from the
 * recording runtime, and the fixed messages are read back from the DOM, so a component that does
 * not draw them shows none. A click needs a control to press (`data-press`, or the component being
 * a button): a component without one throws, so it cannot pass a click fixture by omission. The
 * one exception is a click the fixture expects refused as `confirm_required`, on a component that
 * is a confirm gate (see `isConfirmGate`), and the other the `choose` of nothing in a group of radios,
 * which clears the runtime's selection before the real `Send` is pressed (see `chooseOptions`).
 * A `submit` is Enter in a text field
 * (else the submit button), and a form submitted without `preventDefault` fails the step: the page
 * would have navigated to itself with what was typed in its address.
 */
export function domInteractions(params: {
  container: HTMLElement;
  recorder: ActionRecorder;
  scripted: ScriptedPort;
  /** The `submit` events the page saw, each with whether a handler called `preventDefault` by the time it reached the window. */
  submissions: { prevented: boolean }[];
  /** The components whose click the fixture expects the runtime to refuse as `confirm_required`: only these may skip the DOM. */
  gates: ReadonlySet<string>;
}): Pick<Mounted, 'interact' | 'sent'> {
  const { container, recorder, scripted, submissions, gates } = params;

  return {
    interact: async ({ step, answer }) => {
      const id = componentIdSchema.parse(step.component);
      const element = componentElement({ container, id });
      const view = heldView(recorder);

      if (element === undefined || view === undefined) {
        return { refused: 'unknown_component', fieldErrors: {} };
      }

      scripted.answerWith(answer);
      recorder.forget();

      if (step.do === 'click' && gates.has(id) && isConfirmGate(element)) {
        await recorder.runtime.actions().dispatch({ view, id });
      } else {
        await perform({
          element,
          step,
          user: userEvent.setup(),
          clearSelection: () => recorder.runtime.local().select({ view, id, values: [] }),
        });
      }

      await act(async () => {
        await recorder.idle();
      });

      if (submissions.splice(0).some(({ prevented }) => !prevented)) {
        throw new Error('a form was submitted natively: its handler did not call preventDefault');
      }

      const result = recorder.latest();

      return {
        ...(result && !result.sent && { refused: result.reason }),
        ...shownBy(element),
      };
    },
    sent: () => [...scripted.fake.sent],
  };
}
