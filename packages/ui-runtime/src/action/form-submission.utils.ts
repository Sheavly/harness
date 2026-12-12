import { validateField, validateValues } from '@sheavly/protocol/view/field-check.utils';
import { CHOICE_VALUES_KEY } from '@sheavly/protocol/view/view.constants';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ChoiceSelection, FormSubmission } from './action.types.js';

/** Whether a value counts as given: the form's empty state (`undefined`, `null`, `''`) is not. */
function isGiven(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

/**
 * What submitting a form comes to: the values are checked against the fields by the protocol's
 * constraint language, the same function and the same words every runtime uses, and a message for
 * any field means nothing is sent. The values sent are the form's own fields that were given (a
 * name the form has not is never sent, whatever `values` holds), each as it is, so an empty text,
 * a cleared number and an untouched select are left out. A message never repeats the value.
 */
export function formSubmission(params: {
  form: ViewComponentOf<'form'>;
  values: Record<string, unknown>;
}): FormSubmission {
  const { form, values } = params;
  const fieldErrors = validateValues({ fields: form.fields, values });

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  const given: Record<string, unknown> = {};

  for (const { name } of form.fields) {
    if (Object.hasOwn(values, name) && isGiven(values[name])) given[name] = values[name];
  }

  return { ok: true, values: given };
}

/**
 * What sending a choice comes to: the selection must name options, each once, and as many as the
 * choice takes (exactly one when it is not `multiple`). The rules are those of a multiselect field,
 * so the words are the protocol's (`select at least 1`). A UI that picks from the options it shows
 * meets them only at the bounds.
 */
export function choiceSelection(params: {
  choice: ViewComponentOf<'choice'>;
  selected: readonly string[];
}): ChoiceSelection {
  const { choice, selected } = params;
  const { multiple } = choice;
  const message = validateField({
    field: {
      name: CHOICE_VALUES_KEY,
      label: CHOICE_VALUES_KEY,
      kind: 'multiselect',
      options: choice.options,
      minItems: multiple ? (multiple.min ?? 0) : 1,
      maxItems: multiple ? (multiple.max ?? choice.options.length) : 1,
    },
    value: selected,
  });

  return message === undefined
    ? { ok: true, values: { [CHOICE_VALUES_KEY]: [...selected] } }
    : { ok: false, message };
}
