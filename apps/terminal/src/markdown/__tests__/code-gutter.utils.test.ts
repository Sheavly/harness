import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { fenceRow } from '../code-gutter.utils.js';

/** The row as text: the cut closes any style it leaves open with a reset, which is not text. */
const row = (params: { gutter: string; code: string; width: number }) =>
  stripVTControlCharacters(fenceRow(params));

describe('fenceRow', () => {
  it('puts the gutter before the code and drops trailing spaces', () => {
    expect(row({ gutter: '  ', code: 'a  ', width: 20 })).toBe('  a');
  });

  it('cuts a line wider than what the gutter leaves with …, never past the width', () => {
    expect(row({ gutter: '  ', code: 'abcdefghij', width: 8 })).toBe('  abcde…');
  });

  it('cuts the gutter itself when the width is narrower than it: the row never passes the width', () => {
    expect(row({ gutter: '    ', code: 'abc', width: 2 })).toBe('  ');
  });
});
