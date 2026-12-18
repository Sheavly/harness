import { describe, expect, it } from 'vitest';
import { widthClassOf } from '../width-class.utils.js';

describe('widthClassOf', () => {
  it.each([
    [0, 'narrow'],
    [320, 'narrow'],
    [479.9, 'narrow'],
    [480, 'medium'],
    [800, 'medium'],
    [1023.9, 'medium'],
    [1024, 'wide'],
    [4000, 'wide'],
  ] as const)('puts a box %s px wide in the %s class', (width, expected) => {
    expect(widthClassOf(width)).toBe(expected);
  });

  it('counts a width that is no number as the narrowest', () => {
    expect(widthClassOf(Number.NaN)).toBe('narrow');
    expect(widthClassOf(-5)).toBe('narrow');
  });
});
