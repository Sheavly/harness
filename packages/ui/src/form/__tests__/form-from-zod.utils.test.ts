import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validateField } from '@sheavly/protocol/view/field-check.utils';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import type { ViewField } from '@sheavly/protocol/view/view.types';
import { ui } from '../../builders/builders.utils.js';
import { FormFromZodError } from '../form.errors.js';
import type { FormFromZodOptions } from '../form.types.js';

const base: FormFromZodOptions = { id: 'f', submit: { label: 'Save', action: 'save' } };

function formOf(shape: z.ZodRawShape, options: Partial<FormFromZodOptions> = {}) {
  return ui.form.fromZod(z.strictObject(shape), { ...base, ...options });
}

function fieldsOf(shape: z.ZodRawShape, options: Partial<FormFromZodOptions> = {}) {
  return formOf(shape, options).fields;
}

function refusal(run: () => unknown): FormFromZodError {
  try {
    run();
  } catch (caughtError) {
    if (caughtError instanceof FormFromZodError) return caughtError;

    throw caughtError;
  }

  throw new Error('expected the schema to be refused');
}

describe('ui.form.fromZod: the form', () => {
  it('is a form with the options’ id, submit (a name is an action) and title, and the wire accepts it', () => {
    const form = formOf({ name: z.string() }, { title: 'New', cancel: { label: 'Back' } });

    expect(form).toEqual({
      type: 'form',
      id: 'f',
      title: 'New',
      fields: [{ kind: 'text', name: 'name', label: 'name', required: true }],
      submit: { label: 'Save', action: { name: 'save' } },
      cancel: { label: 'Back' },
    });
    expect(validateView(ui.stack(form))).toEqual([]);
  });

  it('keeps the keys in the order of the object', () => {
    expect(fieldsOf({ b: z.string(), a: z.boolean() }).map(({ name }) => name)).toEqual(['b', 'a']);
  });
});

describe('ui.form.fromZod: text', () => {
  it('maps length bounds, exact length, optional, default and format', () => {
    expect(
      fieldsOf({
        a: z.string().min(2).max(9),
        b: z.string().length(4).optional(),
        c: z.string().default('x'),
        d: z.email(),
        e: z.url().max(500),
        f: z.string().nonempty(),
      }),
    ).toEqual([
      { kind: 'text', name: 'a', label: 'a', required: true, minLength: 2, maxLength: 9 },
      { kind: 'text', name: 'b', label: 'b', minLength: 4, maxLength: 4 },
      { kind: 'text', name: 'c', label: 'c', default: 'x' },
      { kind: 'text', name: 'd', label: 'd', required: true, format: 'email' },
      { kind: 'text', name: 'e', label: 'e', required: true, maxLength: 500, format: 'url' },
      { kind: 'text', name: 'f', label: 'f', required: true, minLength: 1 },
    ]);
  });

  it('takes the tightest of several bounds', () => {
    const [field] = fieldsOf({ a: z.string().min(2).min(5).max(20).max(10) });

    expect(field).toMatchObject({ minLength: 5, maxLength: 10 });
  });

  it('takes the label, help, placeholder and multiline from the options, and help from describe()', () => {
    const fields = fieldsOf(
      { a: z.string().describe('Shown as help'), b: z.string().describe('ignored') },
      {
        fields: {
          a: { label: 'Name', placeholder: 'Jane', multiline: true },
          b: { help: 'Own help' },
        },
      },
    );

    expect(fields).toEqual([
      {
        kind: 'text',
        name: 'a',
        label: 'Name',
        help: 'Shown as help',
        required: true,
        placeholder: 'Jane',
        multiline: true,
      },
      { kind: 'text', name: 'b', label: 'b', help: 'Own help', required: true },
    ]);
  });

  it('maps an anchored regex to a pattern that matches the whole value, given a message and a max length', () => {
    const [field] = fieldsOf(
      {
        code: z
          .string()
          .max(6)
          .regex(/^[A-Z]{2}[0-9]{4}$/),
      },
      { fields: { code: { patternMessage: 'Two letters, four digits' } } },
    );

    expect(field).toMatchObject({
      kind: 'text',
      maxLength: 6,
      pattern: { source: '[A-Z]{2}[0-9]{4}', message: 'Two letters, four digits' },
    });
  });

  it.each([
    ['has no message', z.string().max(6).regex(/^a$/), undefined, 'patternMessage'],
    ['is not anchored', z.string().max(6).regex(/a+/), 'm', 'whole value'],
    ['has flags', z.string().max(6).regex(/^a$/i), 'm', 'flags'],
    ['has no max length', z.string().regex(/^a$/), 'm', 'max length'],
    [
      'has a max length over the pattern limit',
      z.string().max(5000).regex(/^a$/),
      'm',
      'max length',
    ],
    [
      'is outside the pattern grammar',
      z
        .string()
        .max(6)
        .regex(/^a*a*a*a*b$/),
      'm',
      'grammar',
    ],
    ['is one of two', z.string().max(6).regex(/^a$/).regex(/^b$/), 'm', 'one regex'],
    ['has a top-level alternation (^a|b$ is ^a or b$)', z.string().max(6).regex(/^a|b$/), 'm', '|'],
    [
      'has a top-level alternation after a group',
      z
        .string()
        .max(6)
        .regex(/^(a)|b$/),
      'm',
      '|',
    ],
  ])('refuses a regex that %s, naming the key', (_name, schema, message, reason) => {
    const error = refusal(() =>
      ui.form.fromZod(z.strictObject({ code: schema }), {
        ...base,
        fields: message === undefined ? {} : { code: { patternMessage: message } },
      }),
    );

    expect(error.path).toBe('code');
    expect(error.reason).toContain(reason);
    expect(error.message).toContain('"code"');
  });
});

describe('ui.form.fromZod: an alternation that is not at the top level', () => {
  it.each([
    ['in a group', /^(?:a|b)$/, '(?:a|b)'],
    ['escaped', /^a\|b$/, 'a\\|b'],
  ])('is kept when it is %s', (_name, regex, source) => {
    const [field] = fieldsOf(
      { code: z.string().max(6).regex(regex) },
      { fields: { code: { patternMessage: 'm' } } },
    );

    expect(field).toMatchObject({ pattern: { source } });
  });
});

describe('ui.form.fromZod: number, toggle, select and multiselect', () => {
  it('maps inclusive bounds, whole numbers, a step and a default', () => {
    expect(
      fieldsOf({
        a: z.number().min(1).max(9),
        b: z.int().optional(),
        c: z.number().int().multipleOf(5).default(10),
        d: z.number().multipleOf(0.5),
      }),
    ).toEqual([
      { kind: 'number', name: 'a', label: 'a', required: true, min: 1, max: 9 },
      { kind: 'number', name: 'b', label: 'b', integer: true },
      { kind: 'number', name: 'c', label: 'c', default: 10, integer: true, step: 5 },
      { kind: 'number', name: 'd', label: 'd', required: true, step: 0.5 },
    ]);
  });

  it('maps a boolean to a toggle, with its default', () => {
    expect(fieldsOf({ on: z.boolean(), off: z.boolean().default(false) })).toEqual([
      { kind: 'toggle', name: 'on', label: 'on' },
      { kind: 'toggle', name: 'off', label: 'off', default: false },
    ]);
  });

  it('maps an enum to a select, with labels from the options and a default', () => {
    const fields = fieldsOf(
      { level: z.enum(['low', 'high']).default('low') },
      { fields: { level: { optionLabels: { high: 'High!' } } } },
    );

    expect(fields).toEqual([
      {
        kind: 'select',
        name: 'level',
        label: 'level',
        default: 'low',
        options: [
          { value: 'low', label: 'low' },
          { value: 'high', label: 'High!' },
        ],
      },
    ]);
  });

  it('reads a native enum by its values, and does not read a prototype property as a label', () => {
    const [field] = fieldsOf(
      { kind: z.enum({ A: 'constructor', B: 'b' }) },
      { fields: { kind: { optionLabels: {} } } },
    );

    expect(field).toMatchObject({
      options: [
        { value: 'constructor', label: 'constructor' },
        { value: 'b', label: 'b' },
      ],
    });
  });

  it('maps a list of an enum to a multiselect with its bounds and default', () => {
    const [field] = fieldsOf({
      tags: z
        .array(z.enum(['a', 'b', 'c']))
        .min(1)
        .max(2)
        .default(['a']),
    });

    expect(field).toEqual({
      kind: 'multiselect',
      name: 'tags',
      label: 'tags',
      default: ['a'],
      minItems: 1,
      maxItems: 2,
      options: [
        { value: 'a', label: 'a' },
        { value: 'b', label: 'b' },
        { value: 'c', label: 'c' },
      ],
    });
  });
});

describe('ui.form.fromZod: what a UI checks is what the schema checks', () => {
  const cases: [string, z.ZodType, unknown[]][] = [
    ['text length', z.string().min(2).max(4), ['', 'a', 'ab', 'abcd', 'abcde']],
    ['email', z.email(), ['a@b.co', 'nope', 'a b@c.de']],
    ['number bounds', z.number().min(1).max(3), [0, 1, 2, 3, 4]],
    ['whole numbers', z.int(), [1, 1.5, -2]],
    ['a step', z.number().multipleOf(0.5), [0, 0.5, 0.75, 2]],
    ['an enum', z.enum(['a', 'b']), ['a', 'b', 'c']],
  ];

  it.each(cases)('agrees with zod about %s', (_name, schema, values) => {
    const [field] = fieldsOf({ value: schema });

    for (const value of values) {
      const empty = value === '';

      if (empty) continue;

      const zodAccepts = schema.safeParse(value).success;

      expect(validateField({ field: field as ViewField, value }) === undefined, String(value)).toBe(
        zodAccepts,
      );
    }
  });
});

describe('ui.form.fromZod: refusals', () => {
  it.each([
    ['a union', z.union([z.string(), z.number()]), 'union'],
    ['a nested object', z.object({ a: z.string() }), 'object'],
    ['a list of strings', z.array(z.string()), 'a list can only hold an enum'],
    ['a nullable', z.string().nullable(), 'nullable'],
    ['a transform', z.string().transform((value) => value.length), 'pipe'],
    ['a refinement', z.string().refine((value) => value !== 'x'), 'refine'],
    ['a custom check', z.number().superRefine(() => undefined), 'refinement'],
    ['a literal', z.literal('x'), 'literal'],
    ['a record', z.record(z.string(), z.string()), 'record'],
    ['a date', z.date(), 'date'],
    ['a trim', z.string().trim(), 'overwrite'],
    ['startsWith', z.string().startsWith('x'), 'starts_with'],
    ['a uuid', z.uuid(), 'uuid'],
    ['an exclusive bound', z.number().gt(1), 'exclusive'],
    ['a float32', z.float32(), 'float32'],
    ['a step the min is not a multiple of', z.number().min(1).multipleOf(5), 'multipleOf'],
    ['an email and a url', z.string().check(z.email(), z.url()), 'not both'],
    ['a number list', z.array(z.enum(['a'])).refine(() => true), 'refine'],
    ['a list of a nullable enum', z.array(z.enum(['a']).nullable()), 'enum'],
    ['an optional list of lists', z.array(z.array(z.enum(['a']))), 'enum'],
  ])('refuses %s, naming the key and the reason', (_name, schema, reason) => {
    const error = refusal(() => ui.form.fromZod(z.strictObject({ field: schema }), base));

    expect(error.path).toBe('field');
    expect(error.reason).toContain(reason);
    expect(error.message).toBe(`form field "field": ${error.reason}`);
  });

  it('refuses a schema that is not an object, and one that allows unknown keys', () => {
    expect(refusal(() => ui.form.fromZod(z.string(), base)).path).toBe('schema');
    expect(refusal(() => ui.form.fromZod(z.looseObject({ a: z.string() }), base)).path).toBe(
      'schema',
    );
  });

  it('refuses options for a key the schema does not have', () => {
    const error = refusal(() =>
      ui.form.fromZod(z.strictObject({ a: z.string() }), {
        ...base,
        fields: { typo: { label: 'x' } },
      }),
    );

    expect(error.path).toBe('typo');
  });

  it('refuses a key that is not a field name, and more fields than a form holds', () => {
    expect(refusal(() => formOf({ Name: z.string() })).path).toBe('Name');

    const many = Object.fromEntries(
      Array.from({ length: 33 }, (_, i) => [`f${String(i)}`, z.string()]),
    );

    expect(refusal(() => formOf(many)).path).toBe('schema');
  });

  it('gives the catalogue’s refusal as a fixed reason and a path, never zod’s message', () => {
    const many = Object.fromEntries(
      Array.from({ length: 33 }, (_, i) => [`f${String(i)}`, z.string()]),
    );
    const { reason } = refusal(() => formOf(many));

    expect(reason).toBe('the form built is not one the catalogue accepts (at fields)');
    expect(reason).not.toMatch(/too big|expected/i);
  });

  it('refuses a default that is not of the field’s kind', () => {
    expect(refusal(() => formOf({ a: z.string().default(5 as never) })).reason).toContain(
      'default',
    );
  });

  it('never puts a value of the schema in the error', () => {
    const error = refusal(() =>
      formOf({
        a: z
          .string()
          .max(5)
          .regex(/^SECRET-[a-z]+$/),
      }),
    );

    expect(error.message).not.toContain('SECRET');
  });
});
