import { describe, expect, it } from 'vitest';
import { validateField, validateValues } from '../field-check.utils.js';
import { fieldSchema } from '../field.validator.js';
import type { ViewField } from '../view.types.js';

const field = (value: unknown): ViewField => fieldSchema.parse(value);
const text = (extra: object = {}) => field({ kind: 'text', name: 'a', label: 'A', ...extra });
const number = (extra: object = {}) => field({ kind: 'number', name: 'n', label: 'N', ...extra });
const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
];
const select = (extra: object = {}) =>
  field({ kind: 'select', name: 's', label: 'S', options, ...extra });
const multi = (extra: object = {}) =>
  field({ kind: 'multiselect', name: 'm', label: 'M', options, ...extra });
const toggle = field({ kind: 'toggle', name: 't', label: 'T' });

describe('validateField: the fixed messages, one case each', () => {
  it.each([
    ['required text, empty', text({ required: true }), '', 'required'],
    ['required text, missing', text({ required: true }), undefined, 'required'],
    ['required text, null', text({ required: true }), null, 'required'],
    ['optional text, empty', text({ minLength: 3 }), '', undefined],
    ['text that is not text', text(), 5, 'must be text'],
    ['text under minLength 3', text({ minLength: 3 }), 'ab', 'at least 3 characters'],
    ['text under minLength 1', text({ minLength: 1 }), '', undefined],
    ['text at minLength', text({ minLength: 3 }), 'abc', undefined],
    ['text over maxLength 64', text({ maxLength: 64 }), 'a'.repeat(65), 'at most 64 characters'],
    ['text over maxLength 1', text({ maxLength: 1 }), 'ab', 'at most 1 character'],
    ['text at maxLength', text({ maxLength: 64 }), 'a'.repeat(64), undefined],
    ['text over the default 20,000', text(), 'a'.repeat(20_001), 'at most 20000 characters'],
    ['text with a lone minLength of 1 and a char', text({ minLength: 1 }), 'a', undefined],
    ['email ok', text({ format: 'email' }), 'a@b.co', undefined],
    ['email without at', text({ format: 'email' }), 'ab.co', 'not a valid email address'],
    ['email with a space', text({ format: 'email' }), 'a b@c.co', 'not a valid email address'],
    ['email without a dot', text({ format: 'email' }), 'a@b', 'not a valid email address'],
    [
      'email over 254',
      text({ format: 'email' }),
      `${'a'.repeat(250)}@b.co`,
      'not a valid email address',
    ],
    ['url ok', text({ format: 'url' }), 'https://example.com/a', undefined],
    ['url javascript', text({ format: 'url' }), 'javascript:alert(1)', 'not a valid URL'],
    ['url without scheme', text({ format: 'url' }), 'example.com', 'not a valid URL'],
    ['url mailto', text({ format: 'url' }), 'mailto:a@b.co', 'not a valid URL'],
    ['url with a space', text({ format: 'url' }), 'https://a.example/a b', 'not a valid URL'],
    ['identifier ok', text({ format: 'identifier' }), 'my_name-2', undefined],
    [
      'identifier with a digit first',
      text({ format: 'identifier' }),
      '2abc',
      'not a valid identifier',
    ],
    ['identifier with a dot', text({ format: 'identifier' }), 'a.b', 'not a valid identifier'],
    [
      'identifier over 128',
      text({ format: 'identifier' }),
      'a'.repeat(129),
      'not a valid identifier',
    ],
    ['number that is a string', number(), '5', 'must be a number'],
    ['number NaN', number(), Number.NaN, 'must be a number'],
    ['number Infinity', number(), Number.POSITIVE_INFINITY, 'must be a number'],
    ['number missing, required', number({ required: true }), undefined, 'required'],
    ['number missing, optional', number(), undefined, undefined],
    ['fraction for an integer', number({ integer: true }), 1.5, 'must be a whole number'],
    ['number under min', number({ min: 1 }), 0, 'at least 1'],
    ['number over max', number({ max: 10 }), 10.5, 'at most 10'],
    ['negative min', number({ min: -2.5 }), -3, 'at least -2.5'],
    ['number at the limits', number({ min: 1, max: 10 }), 10, undefined],
    ['number off its step', number({ step: 5 }), 7, 'must be in steps of 5'],
    ['number on its step', number({ step: 5 }), 15, undefined],
    ['step counted from min', number({ step: 5, min: 2 }), 7, undefined],
    ['step with a fraction', number({ step: 0.1 }), 0.3, undefined],
    ['toggle true', toggle, true, undefined],
    ['toggle missing', toggle, undefined, undefined],
    ['toggle that is a string', toggle, 'true', 'must be true or false'],
    ['select ok', select(), 'a', undefined],
    ['select unknown value', select(), 'z', 'not one of the options'],
    ['select not a string', select(), 1, 'not one of the options'],
    ['required select, empty', select({ required: true }), '', 'required'],
    ['optional select, empty', select(), '', undefined],
    ['multiselect ok', multi(), ['a', 'b'], undefined],
    ['multiselect missing', multi(), undefined, undefined],
    ['multiselect not a list', multi(), 'a', 'must be a list'],
    ['multiselect unknown', multi(), ['a', 'z'], 'not one of the options'],
    ['multiselect with a number', multi(), [1], 'not one of the options'],
    ['multiselect repeating', multi(), ['a', 'a'], 'each option at most once'],
    ['multiselect under min 1', multi({ minItems: 1 }), [], 'select at least 1'],
    ['multiselect under min 2', multi({ minItems: 2 }), ['a'], 'select at least 2'],
    ['multiselect over max 1', multi({ maxItems: 1 }), ['a', 'b'], 'select at most 1'],
  ])('%s', (_name, subject, value, expected) => {
    expect(validateField({ field: subject, value })).toBe(expected);
  });
});

describe('validateField: patterns', () => {
  const pattern = (source: string) =>
    text({ maxLength: 100, pattern: { source, message: 'letters only' } });

  it('answers with the pattern message, and must match the whole value', () => {
    expect(validateField({ field: pattern('[a-z]+'), value: 'abc' })).toBeUndefined();
    expect(validateField({ field: pattern('[a-z]+'), value: 'abc1' })).toBe('letters only');
    expect(validateField({ field: pattern('[a-z]+'), value: '1abc' })).toBe('letters only');
  });

  it('is anchored even when the source holds an alternation', () => {
    expect(validateField({ field: pattern('a|b'), value: 'a' })).toBeUndefined();
    expect(validateField({ field: pattern('a|b'), value: 'ab' })).toBe('letters only');
  });

  it('reads the `v` flag: set operations and properties', () => {
    expect(validateField({ field: pattern('[\\p{L}--[a-z]]+'), value: 'ÄÖ' })).toBeUndefined();
    expect(validateField({ field: pattern('[\\p{L}--[a-z]]+'), value: 'abc' })).toBe(
      'letters only',
    );
  });

  it('runs only on a value of at most 2,000 characters', () => {
    const subject = field({
      kind: 'text',
      name: 'a',
      label: 'A',
      maxLength: 2000,
      pattern: { source: '.*', message: 'x' },
    });

    expect(validateField({ field: subject, value: 'a'.repeat(2000) })).toBeUndefined();
    expect(validateField({ field: subject, value: 'a'.repeat(2001) })).toBe(
      'at most 2000 characters',
    );
  });

  it('answers the pattern message, never the value, when an unvalidated field has a bad pattern', () => {
    const broken = {
      kind: 'text',
      name: 'a',
      label: 'A',
      pattern: { source: '(', message: 'nope' },
    };

    expect(validateField({ field: broken as ViewField, value: 'secret' })).toBe('nope');
  });
});

describe('validateField never echoes a value', () => {
  it('says nothing of the value in any message', () => {
    const subjects: [ViewField, unknown][] = [
      [text({ maxLength: 5 }), 'SECRET-VALUE'],
      [select(), 'SECRET-VALUE'],
      [multi(), ['SECRET-VALUE']],
      [text({ format: 'email' }), 'SECRET-VALUE'],
      [number(), 'SECRET-VALUE'],
    ];

    for (const [subject, value] of subjects) {
      expect(validateField({ field: subject, value })).not.toContain('SECRET');
    }
  });

  it('is deterministic', () => {
    expect(validateField({ field: text({ maxLength: 5 }), value: 'abcdefg' })).toBe(
      validateField({ field: text({ maxLength: 5 }), value: 'abcdefg' }),
    );
  });
});

describe('validateValues', () => {
  const fields = [text({ name: 'url', required: true }), number({ name: 'count', max: 3 }), toggle];

  it('answers one message per failing field, by name', () => {
    expect(validateValues({ fields, values: { count: 9 } })).toEqual({
      url: 'required',
      count: 'at most 3',
    });
  });

  it('answers nothing when every value holds', () => {
    expect(validateValues({ fields, values: { url: 'x', count: 3, t: false } })).toEqual({});
  });

  it('ignores a value no field names', () => {
    expect(validateValues({ fields: [], values: { other: 1 } })).toEqual({});
  });

  it('reads own values only: a field named like an inherited property is absent, not a function', () => {
    for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
      expect(validateValues({ fields: [text({ name })], values: {} })).toEqual({});
      expect(validateValues({ fields: [text({ name, required: true })], values: {} })).toEqual({
        [name]: 'required',
      });
      expect(validateValues({ fields: [text({ name })], values: { [name]: 'x' } })).toEqual({});
    }
  });

  it('refuses values that hold `__proto__` as an own key, as JSON.parse makes it', () => {
    const values = JSON.parse('{"__proto__":{"a":1},"url":"x"}') as Record<string, unknown>;

    expect(validateValues({ fields, values })).toEqual({
      url: 'the values hold a name that is not allowed',
      count: 'the values hold a name that is not allowed',
      t: 'the values hold a name that is not allowed',
    });
  });
});
