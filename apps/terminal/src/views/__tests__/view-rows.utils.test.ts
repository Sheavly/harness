import { describe, expect, it } from 'vitest';
import { clipRows, updatedNote } from '../view-rows.utils.js';

describe('clipRows', () => {
  it('keeps rows that fit as they are', () => {
    expect(clipRows({ rows: ['a', 'b'], max: 2 })).toEqual(['a', 'b']);
  });

  it('keeps the first rows and says how many it left out, within the maximum', () => {
    expect(clipRows({ rows: ['a', 'b', 'c', 'd', 'e'], max: 3 })).toEqual([
      'a',
      'b',
      '… 3 more rows',
    ]);
  });

  it('never gives fewer than one row', () => {
    expect(clipRows({ rows: ['a', 'b'], max: 0 })).toEqual(['… 2 more rows']);
  });
});

describe('updatedNote', () => {
  it('says nothing for a view that did not change', () => {
    expect(updatedNote(0)).toBe('');
  });

  it('counts the changes, in the singular for one', () => {
    expect(updatedNote(1)).toBe('(updated 1 time)');
    expect(updatedNote(3)).toBe('(updated 3 times)');
  });
});
