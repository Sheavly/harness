import { validateValues } from '@sheavly/protocol/view/field-check.utils';
import type { ViewComponentOf, ViewField } from '@sheavly/protocol/view/view.types';
import { SimulationError } from '../simulation/simulation.errors.js';

/**
 * What a form shows before anyone types: each field's default, a toggle off and a multiselect
 * with nothing picked when it has none. A text, number or select without a default is empty,
 * which is "not given" and so absent from the values.
 */
export function initialValues(fields: readonly ViewField[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};

  for (const field of fields) {
    if (field.default !== undefined) values[field.name] = field.default;
    else if (field.kind === 'toggle') values[field.name] = false;
    else if (field.kind === 'multiselect') values[field.name] = [];
  }

  return values;
}

/**
 * The values a form sends, after the local validation a UI does before it sends anything. A
 * value that breaks a field's constraint throws with the field's name and the fixed message of
 * the constraint language (which never repeats the value).
 */
export function checkedFormValues(params: {
  form: ViewComponentOf<'form'>;
  values: Record<string, unknown>;
}): Record<string, unknown> {
  const { form, values } = params;
  const errors = validateValues({ fields: form.fields, values });
  const broken = Object.entries(errors).map(([name, message]) => `${name}: ${message}`);

  if (broken.length > 0) {
    throw new SimulationError(
      'invalid_values',
      `the form "${form.id}" would not be sent, a UI refuses it locally (${broken.join('; ')})`,
    );
  }

  return values;
}

/**
 * The selection of a choice as `values`: each value an option, none twice, and as many as the
 * choice allows (exactly one when it is not `multiple`).
 */
export function checkedSelection(params: {
  choice: ViewComponentOf<'choice'>;
  selected: readonly string[];
}): readonly string[] {
  const { choice, selected } = params;
  const options = choice.options.map(({ value }) => value);
  const { multiple } = choice;
  const min = multiple ? (multiple.min ?? 0) : 1;
  const max = multiple ? (multiple.max ?? options.length) : 1;
  const problem = selectionProblem({ options, selected, min, max });

  if (problem !== undefined) {
    throw new SimulationError(
      'invalid_values',
      `the choice "${choice.id}" would not be sent: ${problem}`,
    );
  }

  return selected;
}

function selectionProblem(params: {
  options: readonly string[];
  selected: readonly string[];
  min: number;
  max: number;
}): string | undefined {
  const { options, selected, min, max } = params;

  if (!selected.every((value) => options.includes(value))) {
    return 'a value is not one of the options';
  }

  if (new Set(selected).size !== selected.length) return 'each option at most once';

  if (selected.length < min) return `choose at least ${String(min)}`;

  return selected.length > max ? `choose at most ${String(max)}` : undefined;
}
