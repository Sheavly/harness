import type { ViewComponentOf, ViewField } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { simulate } from '@sheavly/ui/testing/simulate.fake';
import { describe, expect, it } from 'vitest';
import { effectiveValues, initialValues } from '../form-values.utils.js';

const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
];

const FIELD_SETS: [string, ViewField[]][] = [
  ['no fields', []],
  [
    'defaults of every kind',
    [
      { name: 'title', label: 'T', kind: 'text', default: 'x' },
      { name: 'count', label: 'C', kind: 'number', default: 3 },
      { name: 'on', label: 'O', kind: 'toggle', default: true },
      { name: 'level', label: 'L', kind: 'select', default: 'a', options },
      { name: 'tags', label: 'G', kind: 'multiselect', default: ['b'], options },
    ],
  ],
  [
    'no defaults',
    [
      { name: 'title', label: 'T', kind: 'text' },
      { name: 'count', label: 'C', kind: 'number' },
      { name: 'on', label: 'O', kind: 'toggle' },
      { name: 'level', label: 'L', kind: 'select', options },
      { name: 'tags', label: 'G', kind: 'multiselect', options },
    ],
  ],
];

describe('initialValues', () => {
  it.each(FIELD_SETS)(
    'gives a form the values the oracle of @sheavly/ui sends for it: %s',
    (_, fields) => {
      const form: ViewComponentOf<'form'> = {
        type: 'form',
        id: componentIdSchema.parse('f'),
        fields,
        submit: { label: 'Go', action: { name: 'go' } },
      };
      const oracle = simulate({ root: form, key: 'main' }).submit('f');

      expect(initialValues(fields)).toEqual(oracle.values ?? {});
    },
  );
});

describe('effectiveValues', () => {
  const fields = FIELD_SETS[1]?.[1] ?? [];

  it('lays what the user edited over the defaults, for the fields the form still has', () => {
    const dirty = new Map([
      ['title', { kind: 'text' as const, value: 'mine' }],
      ['gone', { kind: 'text' as const, value: 'ignored' }],
    ]);

    expect(effectiveValues({ fields, dirty })).toEqual({
      title: 'mine',
      count: 3,
      on: true,
      level: 'a',
      tags: ['b'],
    });
  });

  it('holds a cleared field as cleared, not as its default', () => {
    const dirty = new Map([['count', { kind: 'number' as const, value: null }]]);

    expect(effectiveValues({ fields, dirty })).toMatchObject({ count: null });
  });
});
