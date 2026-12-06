import { CHOICE_VALUES_KEY } from '@sheavly/protocol/view/view.constants';
import { actionInvocationSchema } from '@sheavly/protocol/view/view.validator';
import type { ViewComponent, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ActionRef } from '../builders/builders.types.js';
import type { ActionInvocation } from '../invocation/invocation.types.js';
import { SimulationError } from '../simulation/simulation.errors.js';
import type {
  IndexedComponent,
  InteractiveType,
  Simulation,
} from '../simulation/simulation.types.js';
import { indexComponents } from './simulate-index.fake.js';
import { checkedFormValues, checkedSelection, initialValues } from './simulate-values.fake.js';
import { normalisedViewOrThrow } from './views.fake.js';

const INTERACTIVE: readonly string[] = ['button', 'form', 'choice', 'confirm'];
const USE: Record<InteractiveType, string> = {
  button: 'click',
  form: 'submit (and fill)',
  choice: 'choose',
  confirm: 'confirm',
};

function isOfType<T extends InteractiveType>(
  component: ViewComponent,
  type: T,
): component is ViewComponentOf<T> {
  return component.type === type;
}

/** The component with that id, as the interaction needs it, or the error saying why not. */
function expectComponent<T extends InteractiveType>(params: {
  index: ReadonlyMap<string, IndexedComponent>;
  id: string;
  type: T;
}): { component: ViewComponentOf<T>; gatedBy: string | undefined } {
  const { index, id, type } = params;
  const entry = index.get(id);

  if (entry === undefined) {
    throw new SimulationError('unknown_component', `the view has no component with id "${id}"`);
  }

  const { component, gatedBy } = entry;

  if (!INTERACTIVE.includes(component.type)) {
    throw new SimulationError(
      'not_interactive',
      `"${id}" is a ${component.type}: a user cannot use it`,
    );
  }

  if (!isOfType(component, type)) {
    const actual = component.type as InteractiveType;

    throw new SimulationError(
      'wrong_kind',
      `"${id}" is a ${actual}: use ${USE[actual]}, not ${USE[type]}`,
    );
  }

  return { component, gatedBy };
}

/** A control inside a `confirm` is sent by the confirm, never by itself. */
function refuseGated(params: { id: string; gatedBy: string | undefined }): void {
  const { id, gatedBy } = params;

  if (gatedBy === undefined) return;

  throw new SimulationError(
    'confirm_required',
    `"${id}" is inside the confirm "${gatedBy}": a user sends it by confirming, so call confirm("${gatedBy}")`,
  );
}

/**
 * The exact body the runtime sends for an action (`ActionInvocation`): the view's key, the id
 * of the component, the action's static payload, and the values when there are some. Parsed
 * with the protocol's schema, so what a test gets is what the extension's `request` sees.
 */
function invocationFor(params: {
  key: string;
  component: string;
  action: ActionRef;
  values?: Record<string, unknown>;
}): ActionInvocation {
  const { key, component, action, values } = params;
  const parsed = actionInvocationSchema.safeParse({
    view: key,
    component,
    ...(action.payload === undefined ? {} : { payload: action.payload }),
    ...(values === undefined ? {} : { values }),
  });

  if (!parsed.success) {
    const where = parsed.error.issues.map(({ path }) => path.join('.') || 'invocation');

    throw new SimulationError('invalid_values', `not a valid invocation (${where.join(', ')})`);
  }

  return parsed.data;
}

/**
 * A view as a user would use it, for a test: the view is normalised first (a view the host would
 * refuse throws `InvalidViewError`), `key` is the view's key as the host stores it, and each
 * interaction returns the exact `ActionInvocation` the runtime sends. A form keeps what was
 * filled until it is submitted; a control inside a `confirm` is sent only by `confirm(id)`.
 */
export function simulate(params: { root: unknown; key: string }): Simulation {
  const { root, key } = params;
  const index = indexComponents(normalisedViewOrThrow(root));
  const drafts = new Map<string, Record<string, unknown>>();

  const draftOf = (form: ViewComponentOf<'form'>) => {
    const draft = drafts.get(form.id) ?? initialValues(form.fields);

    drafts.set(form.id, draft);

    return draft;
  };
  const sendForm = (form: ViewComponentOf<'form'>) =>
    invocationFor({
      key,
      component: form.id,
      action: form.submit.action,
      values: checkedFormValues({ form, values: draftOf(form) }),
    });
  const sendChoice = (params: { choice: ViewComponentOf<'choice'>; selected: readonly string[] }) =>
    invocationFor({
      key,
      component: params.choice.id,
      action: params.choice.action,
      values: { [CHOICE_VALUES_KEY]: checkedSelection(params) },
    });

  return {
    click(id) {
      const { component, gatedBy } = expectComponent({ index, id, type: 'button' });

      refuseGated({ id, gatedBy });

      return invocationFor({ key, component: id, action: component.action });
    },
    fill(id, field, value) {
      const { component: form } = expectComponent({ index, id, type: 'form' });

      if (!form.fields.some(({ name }) => name === field)) {
        throw new SimulationError('unknown_field', `the form "${id}" has no field "${field}"`);
      }

      draftOf(form)[field] = value;
    },
    submit(id) {
      const { component, gatedBy } = expectComponent({ index, id, type: 'form' });

      refuseGated({ id, gatedBy });

      return sendForm(component);
    },
    choose(id, values) {
      const { component, gatedBy } = expectComponent({ index, id, type: 'choice' });

      refuseGated({ id, gatedBy });

      return sendChoice({ choice: component, selected: values });
    },
    confirm(id, values) {
      const { child } = expectComponent({ index, id, type: 'confirm' }).component;

      if (child.type === 'choice') {
        if (values === undefined) {
          throw new SimulationError('invalid_values', `confirm("${id}") needs the chosen values`);
        }

        return sendChoice({ choice: child, selected: values });
      }

      if (values !== undefined) {
        throw new SimulationError(
          'invalid_values',
          `confirm("${id}") takes values only for a choice`,
        );
      }

      if (child.type === 'form') return sendForm(child);

      return invocationFor({ key, component: child.id, action: child.action });
    },
  };
}
