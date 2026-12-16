import { describe, expect, it } from 'vitest';
import { isEqualJson } from '../json-equal.utils.js';

function same(left: unknown, right: unknown) {
  return isEqualJson({ left, right });
}

describe('isEqualJson', () => {
  it('compares primitives by value and tells a type change apart', () => {
    expect(same(1, 1)).toBe(true);
    expect(same('a', 'a')).toBe(true);
    expect(same(null, null)).toBe(true);
    expect(same(undefined, undefined)).toBe(true);
    expect(same(1, 2)).toBe(false);
    expect(same(1, '1')).toBe(false);
    expect(same(null, undefined)).toBe(false);
    expect(same(0, null)).toBe(false);
  });

  it('holds two objects equal whatever the order of their keys', () => {
    expect(same({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(true);
  });

  it('tells objects apart by a differing, missing or extra key', () => {
    expect(same({ a: 1 }, { a: 2 })).toBe(false);
    expect(same({ a: 1 }, { b: 1 })).toBe(false);
    expect(same({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(same({ a: 1, b: 2 }, { a: 1 })).toBe(false);
    expect(same({ a: undefined }, { b: undefined })).toBe(false);
  });

  it('compares arrays by position and length', () => {
    expect(same([1, [2, 3]], [1, [2, 3]])).toBe(true);
    expect(same([1, 2], [2, 1])).toBe(false);
    expect(same([1], [1, 2])).toBe(false);
    expect(same([{ a: 1 }], [{ a: 1 }])).toBe(true);
  });

  it('does not take an array for an object, or an object for null', () => {
    expect(same([], {})).toBe(false);
    expect(same({}, null)).toBe(false);
    expect(same({ 0: 'a' }, ['a'])).toBe(false);
  });

  it('throws a RangeError for a cyclic value, as it has no cycle check, and does not hang', () => {
    const left: Record<string, unknown> = { a: 1 };
    const right: Record<string, unknown> = { a: 1 };

    left.self = left;
    right.self = right;

    expect(() => same(left, right)).toThrow(RangeError);
  });

  it('holds two records parsed from the same JSON equal, and one from different JSON not', () => {
    const text = '{"node":"helper","calls":2,"models":[{"id":"m","in":3}]}';

    expect(same(JSON.parse(text), JSON.parse(text))).toBe(true);
    expect(same(JSON.parse(text), JSON.parse(text.replace('"in":3', '"in":4')))).toBe(false);
  });
});
