import { describe, expect, it } from 'vitest';
import type { ViewField } from '@sheavly/protocol/view/view.types';
import { numberBoundsOf, textInputTypeOf } from '../field-attributes.utils.js';
import { ownRead } from '../own-read.utils.js';

type NumberField = Extract<ViewField, { kind: 'number' }>;
type TextField = Extract<ViewField, { kind: 'text' }>;

const number = (more: Partial<NumberField>): NumberField => ({
  name: 'n',
  label: 'N',
  kind: 'number',
  ...more,
});
const text = (more: Partial<TextField>): TextField => ({
  name: 't',
  label: 'T',
  kind: 'text',
  ...more,
});

describe('the attributes of a number input are plain numbers or nothing', () => {
  it('gives min, max and step as they are written when they are plain', () => {
    expect(numberBoundsOf(number({ min: -2, max: 10.5, step: 0.5 }))).toEqual({
      min: '-2',
      max: '10.5',
      step: '0.5',
    });
  });

  it('gives none for a number a browser would read another way: an exponent, or too many digits', () => {
    expect(numberBoundsOf(number({ min: 1e21, max: 1e-7, step: 1234567890123 }))).toEqual({});
  });

  it('steps by one for whole numbers, unless the view gives a step', () => {
    expect(numberBoundsOf(number({ integer: true }))).toEqual({ step: '1' });
    expect(numberBoundsOf(number({ integer: true, step: 2 }))).toEqual({ step: '2' });
  });
});

describe('the kind of input of a text field comes from its format and from nothing else', () => {
  it.each([
    [{ format: 'email' as const }, 'email'],
    [{ format: 'url' as const }, 'url'],
    [{ format: 'identifier' as const }, 'text'],
    [{}, 'text'],
  ])('draws %j as a %s input', (more, expected) => {
    expect(textInputTypeOf(text(more))).toBe(expected);
  });
});

describe('a name of a view is read as an own entry only', () => {
  it('reads what the record holds, and nothing through the prototype', () => {
    expect(ownRead({ record: { a: 'x' }, key: 'a' })).toBe('x');
    expect(ownRead({ record: { a: 'x' }, key: 'constructor' })).toBeUndefined();
    expect(ownRead({ record: {}, key: 'toString' })).toBeUndefined();
  });
});
