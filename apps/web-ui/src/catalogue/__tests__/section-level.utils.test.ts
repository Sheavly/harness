import { describe, expect, it } from 'vitest';
import { headingTagOf } from '../section-level.utils.js';

describe('the heading of a section follows its level and how deep it sits', () => {
  it.each([
    ['a section with no level, at the top, is the second level', undefined, 0, 'h2'],
    ['level 1 at the top is still the second, since the page has its own first', 1, 0, 'h2'],
    ['level 2 at the top is the second', 2, 0, 'h2'],
    ['level 3 at the top is the third', 3, 0, 'h3'],
    ['a section inside a section is one level lower', undefined, 1, 'h3'],
    ['and its level is relative to the section around it', 3, 1, 'h4'],
    ['two sections deep is the fourth level', undefined, 2, 'h4'],
    ['the sixth is the last, however deep it sits', 3, 9, 'h6'],
  ] as const)('%s', (_name, level, depth, expected) => {
    expect(headingTagOf({ level, depth })).toBe(expected);
  });
});
