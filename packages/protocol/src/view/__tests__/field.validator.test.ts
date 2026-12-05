import { describe, expect, it } from 'vitest';
import { fieldSchema, optionsSchema } from '../field.validator.js';

const accepts = (value: unknown) => fieldSchema.safeParse(value).success;
const text = (extra: object = {}) => ({ kind: 'text', name: 'a', label: 'A', ...extra });
const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
];

describe('a field', () => {
  it('is one of text, number, toggle, select and multiselect', () => {
    expect(accepts(text())).toBe(true);
    expect(accepts({ kind: 'number', name: 'n', label: 'N' })).toBe(true);
    expect(accepts({ kind: 'toggle', name: 't', label: 'T', default: true })).toBe(true);
    expect(accepts({ kind: 'select', name: 's', label: 'S', options })).toBe(true);
    expect(accepts({ kind: 'multiselect', name: 'm', label: 'M', options })).toBe(true);
  });

  it('refuses `secret`, which is reserved and not built', () => {
    expect(accepts({ kind: 'secret', name: 'pw', label: 'Password' })).toBe(false);
    expect(accepts({ kind: 'password', name: 'pw', label: 'Password' })).toBe(false);
    expect(accepts({ name: 'x', label: 'X' })).toBe(false);
  });

  it('needs a field name and a label of 1 to 128 characters, and caps help at 500', () => {
    expect(accepts(text({ name: 'Bad-Name' }))).toBe(false);
    expect(accepts(text({ name: undefined }))).toBe(false);
    expect(accepts(text({ label: '' }))).toBe(false);
    expect(accepts(text({ label: 'a'.repeat(128) }))).toBe(true);
    expect(accepts(text({ label: 'a'.repeat(129) }))).toBe(false);
    expect(accepts(text({ help: 'a'.repeat(500) }))).toBe(true);
    expect(accepts(text({ help: 'a'.repeat(501) }))).toBe(false);
  });

  it('refuses unknown keys: the constraint language is closed', () => {
    expect(accepts(text({ validate: 'return true' }))).toBe(false);
    expect(accepts({ kind: 'toggle', name: 't', label: 'T', required: true })).toBe(false);
  });
});

describe('a text field', () => {
  it('takes length limits up to 20,000, a format and a pattern', () => {
    expect(accepts(text({ minLength: 0, maxLength: 20_000 }))).toBe(true);
    expect(accepts(text({ maxLength: 20_001 }))).toBe(false);
    expect(accepts(text({ maxLength: 0 }))).toBe(false);
    expect(accepts(text({ minLength: -1 }))).toBe(false);
    expect(accepts(text({ minLength: 5, maxLength: 4 }))).toBe(false);

    for (const format of ['email', 'url', 'identifier']) {
      expect(accepts(text({ format }))).toBe(true);
    }

    expect(accepts(text({ format: 'phone' }))).toBe(false);
  });

  it('caps a pattern at 200 characters, and its message at 200', () => {
    const pattern = (source: string, message = 'bad') =>
      text({ maxLength: 100, pattern: { source, message } });

    expect(accepts(pattern('a'.repeat(200)))).toBe(true);
    expect(accepts(pattern('a'.repeat(201)))).toBe(false);
    expect(accepts(pattern('a', 'm'.repeat(200)))).toBe(true);
    expect(accepts(pattern('a', 'm'.repeat(201)))).toBe(false);
    expect(accepts(pattern('a', ''))).toBe(false);
  });

  it('refuses a pattern that is not a valid `v`-flag expression', () => {
    for (const source of ['(', '[', 'a{2,1}', '\\', '*a', '(?<n>a)(?<n>b)', '[a-z&&[b]']) {
      expect(accepts(text({ maxLength: 10, pattern: { source, message: 'x' } }))).toBe(false);
    }
  });

  it('refuses a pattern with an unbounded nested repeat', () => {
    for (const source of ['(a+)+$', '(a*)*', '(a|aa)+', '(.*a){2,}', '((a+)b)*', 'a*a*a*a*b']) {
      expect(accepts(text({ maxLength: 10, pattern: { source, message: 'x' } }))).toBe(false);
    }
  });

  it('takes a pattern inside the grammar', () => {
    const source = '[A-Z]{2}[0-9]{4}';

    expect(accepts(text({ maxLength: 6, pattern: { source, message: 'x' } }))).toBe(true);
  });

  it('needs a maxLength of at most 2,000 for a pattern, so one match is bounded by the input', () => {
    const pattern = { source: '[a-z]+', message: 'x' };

    expect(accepts(text({ pattern }))).toBe(false);
    expect(accepts(text({ pattern, maxLength: 2000 }))).toBe(true);
    expect(accepts(text({ pattern, maxLength: 2001 }))).toBe(false);
  });
});

describe('a number field', () => {
  it('takes min, max, a positive step and integer', () => {
    expect(
      accepts({
        kind: 'number',
        name: 'n',
        label: 'N',
        min: -5,
        max: 5,
        step: 0.5,
        integer: false,
      }),
    ).toBe(true);
    expect(accepts({ kind: 'number', name: 'n', label: 'N', min: 5, max: 4 })).toBe(false);
    expect(accepts({ kind: 'number', name: 'n', label: 'N', step: 0 })).toBe(false);
    expect(accepts({ kind: 'number', name: 'n', label: 'N', step: -1 })).toBe(false);
    expect(accepts({ kind: 'number', name: 'n', label: 'N', default: Infinity })).toBe(false);
    expect(accepts({ kind: 'number', name: 'n', label: 'N', default: 'x' })).toBe(false);
  });
});

describe('select and multiselect', () => {
  it('hold 1 to 100 options with unique values', () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ value: `v${index}`, label: 'x' }));
    const select = (value: object[]) => ({ kind: 'select', name: 's', label: 'S', options: value });

    expect(accepts(select(many(100)))).toBe(true);
    expect(accepts(select(many(101)))).toBe(false);
    expect(accepts(select([]))).toBe(false);
    expect(accepts(select([...options, ...options]))).toBe(false);
    expect(optionsSchema(2).safeParse(many(3)).success).toBe(false);
  });

  it('bound the selected count of a multiselect by the options', () => {
    const multi = (extra: object) => ({
      kind: 'multiselect',
      name: 'm',
      label: 'M',
      options,
      ...extra,
    });

    expect(accepts(multi({ minItems: 1, maxItems: 2, default: ['a'] }))).toBe(true);
    expect(accepts(multi({ minItems: 3 }))).toBe(false);
    expect(accepts(multi({ minItems: 2, maxItems: 1 }))).toBe(false);
    expect(accepts(multi({ maxItems: 0 }))).toBe(false);
    expect(accepts(multi({ default: [1] }))).toBe(false);
  });
});
