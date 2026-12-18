import { describe, expect, it } from 'vitest';
import { PROGRESS_STATES } from '@sheavly/protocol/view/component.constants';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { barValueOf, fractionOf, percentOf, stateOf } from '../progress-value.utils.js';

/** A progress holding a value, one the wire would refuse included (NaN, 1e21, -5): a component may see it if the schema were bypassed. */
const holding = (value: ViewComponentOf<'progress'>['value']): ViewComponentOf<'progress'> => ({
  type: 'progress',
  state: 'running',
  ...(value !== undefined && { value }),
});

describe('how far a progress is is a number from 0 to 1 or nothing, whatever it is given', () => {
  it.each([
    [0, 0],
    [0.5, 0.5],
    [1, 1],
    [{ done: 1, total: 4 }, 0.25],
    [{ done: 0, total: 0 }, 0],
    [{ done: 5, total: 0 }, 0],
  ])('reads %j as %s', (value, expected) => {
    expect(fractionOf(holding(value))).toBe(expected);
  });

  it.each([
    ['nothing', undefined],
    ['not a number', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
    ['minus infinite', Number.NEGATIVE_INFINITY],
    ['a done that is not a number', { done: Number.NaN, total: 4 }],
  ])('is indeterminate for %s', (_name, value) => {
    expect(fractionOf(holding(value))).toBeUndefined();
  });

  it.each([
    ['below nothing', -5, 0],
    ['past the end', 7, 1],
    ['far past the end', 1e21, 1],
    ['done past total', { done: 9, total: 3 }, 1],
  ])('holds a value %s to the nearest end', (_name, value, expected) => {
    expect(fractionOf(holding(value))).toBe(expected);
  });

  it('rounds the percent down and writes the bar value in four decimals', () => {
    expect(percentOf(0.999)).toBe(99);
    expect(percentOf(0.29)).toBe(29);
    expect(barValueOf(0.5)).toBe('0.5000');
  });
});

describe('the state of a progress is one of the protocol’s four words', () => {
  it.each(PROGRESS_STATES)('draws %s as itself', (state) => {
    expect(stateOf(state)).toBe(state);
  });

  it.each([
    ['nothing', undefined],
    ['a word that is not a state', 'finished'],
    ['markup', '"><x'],
    ['a prototype name', '__proto__'],
    ['another prototype name', 'constructor'],
    ['a state in capitals', 'DONE'],
  ])('draws %s as running', (_name, state) => {
    expect(stateOf(state)).toBe('running');
  });
});
