import { FIELD_MESSAGES } from '@sheavly/protocol/view/field.constants';
import type { ViewComponentOf, ViewField } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { SimulationError } from '@sheavly/ui/simulation/simulation.errors';
import { simulate } from '@sheavly/ui/testing/simulate.fake';
import { describe, expect, it } from 'vitest';
import { choiceSelection, formSubmission } from '../form-submission.utils.js';

const id = componentIdSchema.parse('thing');
const save = { name: 'save' };
const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
  { value: 'c', label: 'C' },
];

function formOf(fields: ViewField[]): ViewComponentOf<'form'> {
  return { type: 'form', id, fields, submit: { label: 'Go', action: save } };
}

function choiceOf(multiple?: { min?: number; max?: number }): ViewComponentOf<'choice'> {
  return { type: 'choice', id, options, action: save, ...(multiple && { multiple }) };
}

const fields: ViewField[] = [
  { name: 'title', label: 'T', kind: 'text', required: true, maxLength: 5 },
  { name: 'count', label: 'C', kind: 'number', min: 1, max: 3, integer: true },
  { name: 'on', label: 'O', kind: 'toggle' },
  { name: 'level', label: 'L', kind: 'select', options },
  { name: 'tags', label: 'G', kind: 'multiselect', options, minItems: 1, maxItems: 2 },
];

const valid = { title: 'ok', count: 2, on: false, level: 'a', tags: ['b'] };

describe('formSubmission', () => {
  it('sends the fields that were given, by name, and leaves out the ones that were not', () => {
    const result = formSubmission({
      form: formOf(fields),
      values: { ...valid, count: null, level: '', title: 'ok' },
    });

    expect(result).toEqual({ ok: true, values: { title: 'ok', on: false, tags: ['b'] } });
  });

  it('keeps a false toggle, a zero and an empty list: they are given', () => {
    const result = formSubmission({
      form: formOf([
        { name: 'on', label: 'O', kind: 'toggle' },
        { name: 'n', label: 'N', kind: 'number' },
        { name: 'tags', label: 'G', kind: 'multiselect', options },
      ]),
      values: { on: false, n: 0, tags: [] },
    });

    expect(result).toEqual({ ok: true, values: { on: false, n: 0, tags: [] } });
  });

  it('never sends a name the form has not', () => {
    const result = formSubmission({
      form: formOf(fields),
      values: { ...valid, extra: 'sneaky', constructor: 'x' },
    });

    expect(result).toEqual({ ok: true, values: valid });
  });

  it.each([
    ['a required text left empty', { ...valid, title: '' }, { title: FIELD_MESSAGES.required }],
    ['a text too long', { ...valid, title: 'secret-value' }, { title: 'at most 5 characters' }],
    ['a number over its maximum', { ...valid, count: 9 }, { count: 'at most 3' }],
    ['a number that is not whole', { ...valid, count: 1.5 }, { count: FIELD_MESSAGES.notWhole }],
    [
      'a value that is not an option',
      { ...valid, level: 'zzz' },
      { level: FIELD_MESSAGES.notOption },
    ],
    ['too few picks', { ...valid, tags: [] }, { tags: 'select at least 1' }],
    ['too many picks', { ...valid, tags: ['a', 'b', 'c'] }, { tags: 'select at most 2' }],
    ['an option twice', { ...valid, tags: ['a', 'a'] }, { tags: FIELD_MESSAGES.repeatedOption }],
    ['a toggle that is not a boolean', { ...valid, on: 'yes' }, { on: FIELD_MESSAGES.notBoolean }],
  ])('sends nothing and says why for %s', (_, values, fieldErrors) => {
    expect(formSubmission({ form: formOf(fields), values })).toEqual({ ok: false, fieldErrors });
  });

  it('says every broken field, and never repeats the value it was given', () => {
    const result = formSubmission({
      form: formOf(fields),
      values: { ...valid, title: 'secret-value', count: 99 },
    });

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('secret-value');
    expect(result.ok ? [] : Object.keys(result.fieldErrors)).toEqual(['title', 'count']);
  });

  it('refuses a values object that holds an own __proto__ key, for every field', () => {
    const hostile = JSON.parse('{"__proto__":{"a":1},"title":"ok"}') as Record<string, unknown>;
    const result = formSubmission({ form: formOf(fields), values: hostile });

    expect(result).toMatchObject({ ok: false });
    expect(result.ok ? {} : result.fieldErrors).toMatchObject({
      title: FIELD_MESSAGES.invalidName,
    });
  });
});

describe('formSubmission against the oracle of @sheavly/ui', () => {
  const key = 'main';

  function oracleOutcome(values: Record<string, unknown>) {
    const user = simulate({ root: formOf(fields), key });

    for (const [name, value] of Object.entries(values)) user.fill('thing', name, value);

    try {
      return { values: user.submit('thing').values ?? {} };
    } catch (caughtError) {
      if (!(caughtError instanceof SimulationError)) throw caughtError;

      return { message: caughtError.message };
    }
  }

  it.each([
    ['a valid set', valid],
    ['a valid set with the optional fields left out', { title: 'ok' }],
    ['an empty required text', { ...valid, title: '' }],
    ['a number over its maximum', { ...valid, count: 9 }],
    ['a pick that is not an option', { ...valid, tags: ['zzz'] }],
    ['too many picks', { ...valid, tags: ['a', 'b', 'c'] }],
  ])('agrees on %s: the same decision, the same words, the same values', (_, values) => {
    const mine = formSubmission({ form: formOf(fields), values });
    const oracle = oracleOutcome(values);

    if (mine.ok) {
      expect(oracle).toHaveProperty('values');
      // The oracle sends what it was given; the runtime leaves out what is not given.
      const given = Object.fromEntries(
        Object.entries(oracle.values ?? {}).filter(([, value]) => value !== '' && value !== null),
      );

      expect(mine.values).toEqual(given);

      return;
    }

    expect(oracle).toHaveProperty('message');

    for (const [name, message] of Object.entries(mine.fieldErrors)) {
      expect(oracle.message).toContain(`${name}: ${message}`);
    }
  });
});

describe('choiceSelection', () => {
  it.each([
    ['one option of a single choice', undefined, ['a'], true],
    ['nothing from a single choice', undefined, [], false],
    ['two from a single choice', undefined, ['a', 'b'], false],
    ['a value that is not an option', undefined, ['zzz'], false],
    ['an option twice', { max: 3 }, ['a', 'a'], false],
    ['none when a multiple choice takes none', {}, [], true],
    ['too few for a minimum', { min: 2 }, ['a'], false],
    ['too many for a maximum', { max: 1 }, ['a', 'b'], false],
    ['all of them when there is no maximum', { min: 1 }, ['a', 'b', 'c'], true],
  ])('takes %s the way the oracle does: %s', (_, multiple, selected, ok) => {
    const mine = choiceSelection({ choice: choiceOf(multiple), selected });
    const oracleAccepts = () => {
      try {
        simulate({ root: choiceOf(multiple), key: 'main' }).choose('thing', selected);

        return true;
      } catch (caughtError) {
        if (caughtError instanceof SimulationError) return false;

        throw caughtError;
      }
    };

    expect(mine.ok).toBe(ok);
    expect(oracleAccepts()).toBe(ok);
  });

  it('sends the selection under the choice key, and says the protocol words when it breaks a bound', () => {
    expect(choiceSelection({ choice: choiceOf(), selected: ['b'] })).toEqual({
      ok: true,
      values: { selected: ['b'] },
    });
    expect(choiceSelection({ choice: choiceOf(), selected: [] })).toEqual({
      ok: false,
      message: 'select at least 1',
    });
    expect(choiceSelection({ choice: choiceOf({ max: 1 }), selected: ['a', 'b'] })).toEqual({
      ok: false,
      message: 'select at most 1',
    });
  });

  it('words the oracle says choose where the protocol says select, and agrees on the rest', () => {
    const oracleMessage = () => {
      try {
        simulate({ root: choiceOf({ min: 2 }), key: 'main' }).choose('thing', ['a']);
      } catch (caughtError) {
        return caughtError instanceof Error ? caughtError.message : '';
      }

      return '';
    };

    expect(oracleMessage()).toContain('choose at least 2');
    expect(choiceSelection({ choice: choiceOf({ min: 2 }), selected: ['a'] })).toEqual({
      ok: false,
      message: 'select at least 2',
    });
    expect(choiceSelection({ choice: choiceOf(), selected: ['zzz'] })).toEqual({
      ok: false,
      message: FIELD_MESSAGES.notOption,
    });
  });
});
