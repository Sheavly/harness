import { fieldSchema } from '@sheavly/protocol/view/field.validator';
import type { ViewComponentOf, ViewField } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { SimulationError } from '@sheavly/ui/simulation/simulation.errors';
import { simulate } from '@sheavly/ui/testing/simulate.fake';
import { describe, expect, it } from 'vitest';
import { formSubmission } from '../form-submission.utils.js';

const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
  { value: 'c', label: 'C' },
];

/** One field of every kind the wire has, with the constraints that kind has, and the values to try on it. */
const KINDS: Record<ViewField['kind'], { field: ViewField; values: unknown[] }> = {
  text: {
    field: {
      name: 'v',
      label: 'V',
      kind: 'text',
      required: true,
      minLength: 2,
      maxLength: 6,
      pattern: { source: '[a-z]+', message: 'letters only' },
    },
    values: ['ok', '', 'x', 'toolongvalue', 'UPPER', 7, null, undefined, ['ok'], { a: 1 }],
  },
  number: {
    field: { name: 'v', label: 'V', kind: 'number', min: 2, max: 10, step: 2, integer: true },
    values: [4, 0, 12, 3, 4.5, '4', null, undefined, Number.NaN, Number.POSITIVE_INFINITY],
  },
  toggle: {
    field: { name: 'v', label: 'V', kind: 'toggle' },
    values: [true, false, 'yes', 0, null, undefined, []],
  },
  select: {
    field: { name: 'v', label: 'V', kind: 'select', required: true, options },
    values: ['a', 'zzz', '', null, undefined, 7, ['a']],
  },
  multiselect: {
    field: { name: 'v', label: 'V', kind: 'multiselect', options, minItems: 1, maxItems: 2 },
    values: [
      ['a'],
      ['a', 'b'],
      [],
      ['a', 'a'],
      ['a', 'b', 'c'],
      ['zzz'],
      'a',
      null,
      undefined,
      [7],
    ],
  },
};

function formOf(field: ViewField): ViewComponentOf<'form'> {
  return {
    type: 'form',
    id: componentIdSchema.parse('f'),
    fields: [field],
    submit: { label: 'Go', action: { name: 'save' } },
  };
}

/** What the oracle says of a form with `value` typed into its one field. */
function oracleSays(params: { form: ViewComponentOf<'form'>; value: unknown }) {
  const user = simulate({ root: params.form, key: 'main' });

  if (params.value !== undefined) user.fill('f', 'v', params.value);

  try {
    return { values: user.submit('f').values ?? {} };
  } catch (caughtError) {
    if (!(caughtError instanceof SimulationError)) throw caughtError;

    return { message: caughtError.message };
  }
}

const NOT_GIVEN = new Set<unknown>([undefined, null, '']);

describe('formSubmission against the oracle of @sheavly/ui, for every kind of field', () => {
  it('has a case for every kind of field the wire has', () => {
    const wire = fieldSchema.options.map((option) => option.shape.kind.value);

    expect(Object.keys(KINDS).sort()).toEqual(wire.sort());
  });

  it.each(
    Object.entries(KINDS).flatMap(([kind, { field, values }]) =>
      values.map((value) => [kind, value, field] as const),
    ),
  )(
    'agrees on a %s field given %j: the same decision, the same words, the same values',
    (_, value, field) => {
      const form = formOf(field);
      const mine = formSubmission({ form, values: value === undefined ? {} : { v: value } });
      const oracle = oracleSays({ form, value });

      if (mine.ok) {
        expect(oracle).toHaveProperty('values');
        // The oracle sends what it was given; the runtime leaves out what is not given.
        expect(mine.values).toEqual(NOT_GIVEN.has(value) ? {} : oracle.values);

        return;
      }

      expect(oracle).toHaveProperty('message');
      expect(oracle.message).toContain(`v: ${mine.fieldErrors.v ?? ''}`);
    },
  );
});
