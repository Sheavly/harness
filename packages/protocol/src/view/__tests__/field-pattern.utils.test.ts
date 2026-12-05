import { describe, expect, it } from 'vitest';
import { compilePattern, isUsablePattern } from '../field-pattern.utils.js';

describe('compilePattern', () => {
  it('anchors the source: it must match the whole value', () => {
    const pattern = compilePattern('[a-z]+');

    expect(pattern?.test('abc')).toBe(true);
    expect(pattern?.test('abc1')).toBe(false);
    expect(pattern?.test('1abc')).toBe(false);
  });

  it('anchors an alternation as a whole, not each branch', () => {
    expect(compilePattern('a|b')?.test('ab')).toBe(false);
  });

  it('reads the `v` flag: set operations, string literals and nested classes', () => {
    expect(compilePattern('[\\p{L}--[a-z]]')?.test('Ä')).toBe(true);
    expect(compilePattern('[\\p{L}--[a-z]]')?.test('a')).toBe(false);
    expect(compilePattern('[\\q{abc|d}]')?.test('abc')).toBe(true);
  });

  it('answers undefined for an invalid source, and cannot be closed early by the source', () => {
    for (const source of ['(', '[', '*a', 'a{2,1}', '\\', 'a)|(b', '(?<n>a)(?<n>b)']) {
      expect(compilePattern(source)).toBeUndefined();
    }
  });
});

describe('isUsablePattern', () => {
  it.each([
    '[a-z]+',
    '^\\d{3}-\\d{4}$',
    'a?b?',
    '(ab)',
    '(ab){1,5}',
    '(a|b)',
    '[\\(]+',
    '\\(a+\\)',
    '(?:x)?y',
    '[a-z]+(?:\\.[a-z])?',
  ])('accepts %s', (source) => {
    expect(isUsablePattern(source)).toBe(true);
  });

  it.each([
    '(a+)+',
    '(a*)*',
    '(a+)*',
    '(a|aa)+',
    '(.*a){2,}',
    '((a+)b)*',
    '(a+b)+',
    '(?:a+)+',
    '(a|b+)+',
  ])('refuses the nested unbounded repeat %s', (source) => {
    expect(isUsablePattern(source)).toBe(false);
  });

  it('refuses an invalid pattern', () => {
    expect(isUsablePattern('(')).toBe(false);
  });

  it('reads classes and escapes: a parenthesis there is not a group', () => {
    expect(isUsablePattern('[\\(a+]+')).toBe(true);
    expect(isUsablePattern('\\(a+\\)')).toBe(true);
    expect(isUsablePattern('[\\]a+\\)]+')).toBe(true);
    // Under the `v` flag a bare `(` in a class is a syntax error, so it is refused as invalid.
    expect(isUsablePattern('[(a+]+')).toBe(false);
  });

  it('scans a very long source without recursion or a stack overflow', () => {
    // The schema caps the length before this runs; the scanner itself has no recursion.
    expect(isUsablePattern('a'.repeat(1_000_000))).toBe(true);
    expect(isUsablePattern('('.repeat(100_000) + ')'.repeat(100_000))).toBe(false);
  });

  it('refuses a polynomial pattern: two unbounded quantifiers', () => {
    expect(isUsablePattern('a*a*a*a*b')).toBe(false);
  });
});
