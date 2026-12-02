import { describe, expect, it } from 'vitest';
import { escapeLine } from '../escape-line.utils.js';

describe('escapeLine', () => {
  it('leaves a plain title as it is', () => {
    expect(escapeLine({ text: 'Fix the build — now' })).toBe('Fix the build — now');
  });

  it('writes escape, bell and bidirectional override out as text, so none reaches the terminal', () => {
    const line = escapeLine({ text: 'a\u001b[31mred\u0007 \u202Eevil\u200B' });

    expect(line).toBe('a\\u001b[31mred\\u0007 \\u202eevil\\u200b');
    expect(/[\p{Cc}\p{Cf}]/u.test(line)).toBe(false);
  });

  it('squeezes line breaks and tabs into one space, so a title cannot add lines of its own', () => {
    expect(escapeLine({ text: '  one\r\n\ttwo\u2028three  ' })).toBe('one two three');
  });

  it('writes a control character outside the basic plane in braces', () => {
    expect(escapeLine({ text: 'a\u{E0041}b' })).toBe('a\\u{e0041}b');
  });

  it('cuts at the width with an ellipsis, counting an escape at its written length and never cutting it', () => {
    const line = escapeLine({ text: 'ab\u001bcdefgh', max: 6 });

    expect(line).toBe('ab…');
    expect(escapeLine({ text: 'abcdefghij', max: 6 })).toBe('abcde…');
    expect(escapeLine({ text: 'abcdef', max: 6 })).toBe('abcdef');
  });

  it('does not cut a pair of UTF-16 units that make one character', () => {
    expect(escapeLine({ text: '😀😀😀', max: 5 })).toBe('😀😀…');
  });
});
