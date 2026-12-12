import { describe, expect, it, vi } from 'vitest';
import { MAX_ISSUE_INPUT_CHARS, MAX_ISSUES_READ } from '../action.constants.js';
import { hostileRejections } from '../../testing/hostile-rejections.fake.js';
import { failureOf } from '../action-failure.utils.js';

const bad = (message: string) => ({ status: 400, message });
const fieldsOf = (message: string, fieldNames = ['title', 'count']) =>
  Object.keys(failureOf({ thrown: bad(message), fieldNames }).fieldErrors);

describe('failureOf', () => {
  it('maps the statuses of the spec onto the three fixed messages', () => {
    expect(failureOf({ thrown: { status: 404 }, fieldNames: undefined }).message).toBe(
      'action not available',
    );
    expect(failureOf({ thrown: { status: 500 }, fieldNames: undefined }).message).toBe(
      'action failed',
    );
    expect(failureOf({ thrown: bad('x'), fieldNames: undefined })).toEqual({
      message: 'invalid input',
      fieldErrors: {},
    });
  });

  it('names the fields of the form a 400 mentions, in the order it mentions them, once each', () => {
    expect(fieldsOf('values.count: bad; values.title: bad; values.count: worse')).toEqual([
      'count',
      'title',
    ]);
  });

  it('puts the fixed message on a field and nothing the server wrote', () => {
    const { fieldErrors } = failureOf({
      thrown: bad('values.title: \u202E\u001B[2Jsecret'),
      fieldNames: ['title'],
    });

    expect(fieldErrors).toEqual({ title: 'invalid input' });
  });

  it('ignores a field the form has not, a path that is not a value and a name from the prototype chain', () => {
    expect(fieldsOf('values.ghost: bad; title: bad; values.constructor: x; body.title: y')).toEqual(
      [],
    );
    expect(fieldsOf('values.__proto__: polluted; values.toString: x', ['title'])).toEqual([]);
    const plain: Record<string, unknown> = {};

    expect(plain.polluted).toBeUndefined();
  });

  it('is not misled by a semicolon inside an issue’s own text', () => {
    expect(fieldsOf('values.title: must be a, b; or c; values.count: bad')).toEqual([
      'title',
      'count',
    ]);
  });

  it('reads at most the characters and the issues it is bounded to', () => {
    const late = `${'x'.repeat(MAX_ISSUE_INPUT_CHARS)}; values.title: bad`;
    const names = Array.from({ length: MAX_ISSUES_READ + 8 }, (_, index) => `f${String(index)}`);
    const many = names.map((name) => `values.${name}: bad`).join('; ');

    expect(fieldsOf(late)).toEqual([]);
    expect(fieldsOf(many, names)).toHaveLength(MAX_ISSUES_READ);
    expect(() =>
      failureOf({ thrown: bad('x'.repeat(1_000_000)), fieldNames: ['title'] }),
    ).not.toThrow();
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a string', 'values.title: bad'],
    ['a number', 400],
    ['an array', [400]],
    ['a status that is a string', { status: '400', message: 'values.title: bad' }],
    ['a status that is not whole', { status: 400.5, message: 'values.title: bad' }],
    ['a status that is NaN', { status: Number.NaN }],
    ['a status of the prototype', Object.create({ status: 404 }) as object],
  ])('says the action failed for a rejection that is %s', (_, thrown) => {
    expect(failureOf({ thrown, fieldNames: ['title'] })).toEqual({
      message: 'action failed',
      fieldErrors: {},
    });
  });

  it('never runs a getter of a rejection', () => {
    const read = vi.fn(() => 400);
    const thrown = Object.defineProperties(
      {},
      {
        status: { get: read },
        message: { get: read },
      },
    );

    expect(failureOf({ thrown, fieldNames: ['title'] }).message).toBe('action failed');
    expect(read).not.toHaveBeenCalled();
  });

  it.each(hostileRejections())(
    'says the action failed for $name, never throws, and hands back what it could not read',
    ({ thrown, unreadable }) => {
      const failure = failureOf({ thrown, fieldNames: ['title'] });

      expect(failure.message).toBe('action failed');
      expect(failure.fieldErrors).toEqual({});
      expect(failure.unreadable !== undefined).toBe(unreadable);
    },
  );

  it('keeps the error of a field named like a member of Object.prototype', () => {
    const names = ['constructor', 'hasOwnProperty', 'toString', '__proto__'];
    const { fieldErrors } = failureOf({
      thrown: bad(names.map((name) => `values.${name}: bad`).join('; ')),
      fieldNames: names,
    });

    expect(Object.keys(fieldErrors)).toEqual(names);
    expect(Object.getPrototypeOf(fieldErrors)).toBe(Object.prototype);
    expect(Object.hasOwn(fieldErrors, '__proto__')).toBe(true);
    expect(Object.values(fieldErrors)).toEqual(names.map(() => 'invalid input'));
  });
});
