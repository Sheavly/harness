import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { actionInvocationSchema } from '@sheavly/protocol/view/view.validator';
import { invocationOf } from '../invocation.validator.js';

const base = { view: 'run', component: 'rerun' };

describe('invocationOf with no schemas', () => {
  const schema = invocationOf();
  const cases: unknown[] = [
    base,
    { ...base, payload: { a: [1, 2] } },
    { ...base, values: { name: 'x', n: 3 } },
    { ...base, payload: 1, values: {} },
    { ...base, input: { events: [] } },
    { ...base, extra: 1 },
    { view: 'Bad Key', component: 'rerun' },
    { view: 'run', component: 'Bad Id' },
    { view: 'run' },
    { ...base, payload: 'x'.repeat(5000) },
    { ...base, values: { 'Bad Name': 1 } },
    null,
    'x',
  ];

  it.each(cases.map((value, index) => [index, value] as const))(
    'agrees with the protocol’s ActionInvocation on case %i',
    (_index, value) => {
      expect(schema.safeParse(value).success).toBe(actionInvocationSchema.safeParse(value).success);
    },
  );
});

describe('invocationOf with the author’s schemas', () => {
  const schema = invocationOf({
    payload: z.strictObject({ scope: z.enum(['all', 'failed']) }),
    values: z.strictObject({ name: z.string().min(2), age: z.number().int().optional() }),
  });
  const valid = { ...base, payload: { scope: 'failed' }, values: { name: 'Jo' } };

  it('parses an invocation whose payload and values are the author’s', () => {
    expect(schema.parse(valid)).toEqual(valid);

    const parsed = schema.parse({ ...valid, values: { name: 'Jo', age: 3 } });

    // The author's types reach the handler: `payload.scope` and `values.age` are typed.
    expect(parsed.payload.scope).toBe('failed');
    expect(parsed.values.age).toBe(3);
  });

  it.each([
    ['a payload of the wrong shape', { ...valid, payload: { scope: 'other' } }],
    ['a missing payload', { view: 'run', component: 'rerun', values: { name: 'Jo' } }],
    ['values of the wrong shape', { ...valid, values: { name: 'J' } }],
    ['a key the values do not have', { ...valid, values: { name: 'Jo', extra: 1 } }],
    ['an `input`, which exists only once media does', { ...valid, input: {} }],
    ['an unknown key', { ...valid, extra: true }],
    ['a view key that is not one', { ...valid, view: 'Bad Key' }],
    ['a component id that is not one', { ...valid, component: 'x y' }],
  ])('refuses %s', (_name, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });

  it('keeps the protocol’s own caps whatever the author’s schemas say', () => {
    const loose = invocationOf({ payload: z.string(), values: z.record(z.string(), z.string()) });

    expect(loose.safeParse({ ...base, payload: 'x'.repeat(5000), values: {} }).success).toBe(false);
    expect(
      loose.safeParse({
        ...base,
        payload: 'ok',
        values: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`f${String(i)}`, 'v'])),
      }).success,
    ).toBe(false);
  });

  it('applies the author’s transforms and defaults', () => {
    const typed = invocationOf({
      payload: z.object({ n: z.coerce.number() }),
      values: z.object({ tag: z.string().default('none') }),
    });

    expect(typed.parse({ ...base, payload: { n: '4' }, values: {} })).toEqual({
      ...base,
      payload: { n: 4 },
      values: { tag: 'none' },
    });
  });

  it('lets an invocation have no payload when the author’s payload schema allows that', () => {
    const optional = invocationOf({ payload: z.string().optional() });

    expect(optional.safeParse(base).success).toBe(true);
    expect(optional.safeParse({ ...base, payload: 'x' }).success).toBe(true);
    expect(optional.safeParse({ ...base, payload: 5 }).success).toBe(false);
  });

  it('puts no value in what a refusal says about the input’s shape', () => {
    const result = schema.safeParse({ ...valid, payload: { scope: 'SECRET' } });

    expect(JSON.stringify(result.error?.issues)).not.toContain('SECRET');
  });
});
