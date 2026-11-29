import { describe, expect, it } from 'vitest';
import { cutAtCodePoint } from '../item.utils.js';

const PAIR = '\u{1F600}';

describe('cutting text at a code point', () => {
  it('leaves text that fits alone, whatever the bound is', () => {
    expect(cutAtCodePoint({ text: 'abc', max: 3 })).toBe('abc');
    expect(cutAtCodePoint({ text: 'abc', max: 10 })).toBe('abc');
    expect(cutAtCodePoint({ text: PAIR, max: 2 })).toBe(PAIR);
  });

  it('cuts text that does not fit at the bound', () => {
    expect(cutAtCodePoint({ text: 'abcd', max: 3 })).toBe('abc');
    expect(cutAtCodePoint({ text: `a${PAIR}b`, max: 3 })).toBe(`a${PAIR}`);
  });

  it('moves the cut one unit earlier when it would split a pair', () => {
    expect(cutAtCodePoint({ text: `a${PAIR}`, max: 2 })).toBe('a');
    expect(cutAtCodePoint({ text: `a${PAIR}b`, max: 2 })).toBe('a');
  });

  it('cuts everything of text that starts with a pair when there is no room for it', () => {
    expect(cutAtCodePoint({ text: PAIR, max: 0 })).toBe('');
    expect(cutAtCodePoint({ text: PAIR, max: 1 })).toBe('');
  });

  it('holds an empty text, and a lone surrogate that is not half of a pair', () => {
    expect(cutAtCodePoint({ text: '', max: 0 })).toBe('');
    expect(cutAtCodePoint({ text: '\uD83Dab', max: 1 })).toBe('\uD83D');
  });
});
