import { describe, expect, it } from 'vitest';
import { formatCell } from '../cell-format.utils.js';

const shown = (value: number | string, format: unknown) =>
  formatCell({ value, format, locale: 'en-US', timeZone: 'UTC' });

describe('a cell is written in the format of its column, with Intl', () => {
  it.each([
    [1234567.891, 'number', '1,234,567.891'],
    [0.256, 'percent', '25.6%'],
    [0, 'percent', '0%'],
    [500, 'bytes', '500 B'],
    [2048, 'bytes', '2 KB'],
    [1536, 'bytes', '1.5 KB'],
    [9 * 1024 * 1024, 'bytes', '9 MB'],
    [1024 ** 4 * 3, 'bytes', '3 TB'],
    [1024 ** 5, 'bytes', '1,024 TB'],
  ])('writes %s as %s: %s', (value, format, expected) => {
    expect(shown(value, format)).toBe(expected);
  });

  it.each([
    [250, '250 ms'],
    [1500, '1.5 s'],
    [59_000, '59 s'],
    [125_000, '2 m 5 s'],
    [3_725_000, '1 h 2 m'],
  ])('writes %s milliseconds as %s', (value, expected) => {
    expect(shown(value, 'duration')).toBe(expected);
  });

  it('writes a moment given as milliseconds since 1970 in the zone it is given', () => {
    expect(shown(0, 'time')).toBe('Jan 1, 1970, 12:00:00 AM');
    expect(shown(1_709_634_030_000, 'time')).toBe('Mar 5, 2024, 10:20:30 AM');
  });

  it('shows a value as it is when the format cannot read it: never a hidden value', () => {
    expect(shown('2024-03-05T10:20:30Z', 'time')).toBe('2024-03-05T10:20:30Z');
    expect(shown(9e15, 'time')).toBe('9000000000000000');
    expect(shown('many', 'number')).toBe('many');
    expect(shown(-5, 'bytes')).toBe('-5');
    expect(shown(-5, 'duration')).toBe('-5');
    expect(shown(1e300, 'bytes')).toBe('1e+300');
    expect(shown(1e300, 'duration')).toBe('1e+300');
    expect(shown(Number.NaN, 'percent')).toBe('NaN');
  });

  it('shows a number as text for the text format, for no format and for a word that is not one', () => {
    expect(shown(1234, 'text')).toBe('1234');
    expect(shown(1234, undefined)).toBe('1234');
    expect(shown(1234, 'roman')).toBe('1234');
    expect(shown('2 KB', 'bytes')).toBe('2 KB');
  });
});
