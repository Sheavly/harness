import { describe, expect, it } from 'vitest';
import { countLines, describeChange, splitLines } from '../files.utils.js';

describe('countLines', () => {
  it.each([
    [null, 0],
    ['', 0],
    ['a', 1],
    ['a\n', 1],
    ['a\n\n', 2],
    ['\n', 1],
    ['\n\n', 2],
    ['a\nb', 2],
    ['a\nb\n', 2],
    ['a\nb\nc\nd\n', 4],
    ['a\r\nb\r\n', 2],
    ['a\r\nb', 2],
    ['\r\n', 1],
  ])('counts %j as %i lines', (text, lines) => {
    expect(countLines(text)).toBe(lines);
  });
});

describe('splitLines', () => {
  it.each([
    ['', []],
    ['a', ['a']],
    ['a\n', ['a']],
    ['a\n\n', ['a', '']],
    ['a\r\nb\r\n', ['a\r', 'b\r']],
    ['a\nb', ['a', 'b']],
  ])('splits %j into %j, and countLines counts them', (text, lines) => {
    expect(splitLines(text)).toEqual(lines);
    expect(countLines(text)).toBe(lines.length);
  });
});

describe('describeChange', () => {
  it('does not count the empty piece after a trailing newline as a line', () => {
    expect(
      describeChange({ verb: 'Created', path: 'a.txt', before: null, after: 'a\nb\nc\nd\n' }),
    ).toBe('Created a.txt (0 → 4 lines)');
  });

  it('counts the lines of the file before and after an edit', () => {
    expect(
      describeChange({ verb: 'Edited', path: 'a.txt', before: 'a\nb\n', after: 'a\nb\nc' }),
    ).toBe('Edited a.txt (2 → 3 lines)');
  });

  it('counts a deleted file as going to 0 lines', () => {
    expect(describeChange({ verb: 'Deleted', path: 'a.txt', before: 'a\n\n', after: null })).toBe(
      'Deleted a.txt (2 → 0 lines)',
    );
  });
});
