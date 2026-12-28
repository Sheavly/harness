import { describe, expect, it } from 'vitest';
import { shownLine, shownNotes, shownText } from '../shown-text.utils.js';

const multiline = (text: string, maxChars = 1000) => shownText({ text, maxChars, multiline: true });

describe('shownText', () => {
  it('keeps plain text, line breaks and tabs as they are', () => {
    expect(multiline('echo a\n\tb')).toEqual({
      text: 'echo a\n\tb',
      whole: 9,
      cut: false,
      escaped: 0,
    });
  });

  it.each([
    ['a control character', '\u0007', '⟦U+0007⟧'],
    ['an escape sequence start', '\u001b', '⟦U+001B⟧'],
    ['a carriage return that would overwrite a line', '\r', '⟦U+000D⟧'],
    ['a right-to-left override', '\u202e', '⟦U+202E⟧'],
    ['a zero-width space', '\u200b', '⟦U+200B⟧'],
    ['a tag character', '\u{e0041}', '⟦U+E0041⟧'],
    ['a no-break space that looks like a space', '\u00a0', '⟦U+00A0⟧'],
    ['a line separator', '\u2028', '⟦U+2028⟧'],
    ['a variation selector', '\ufe0f', '⟦U+FE0F⟧'],
    ['a lone surrogate', '\ud800', '⟦U+D800⟧'],
    ['an escape mark the model wrote itself', '⟦', '⟦U+27E6⟧'],
  ])('shows %s as its code point, so it cannot hide', (_name, char, shown) => {
    expect(multiline(`a${char}b`)).toMatchObject({ text: `a${shown}b`, escaped: 1 });
  });

  it('cannot be made to look like an escape the presenter wrote', () => {
    const forged = '⟦U+0041⟧';

    expect(multiline(forged).text).toBe('⟦U+27E6⟧U+0041⟦U+27E7⟧');
  });

  it('says a cut, with the whole length, and never cuts inside an escape or a pair', () => {
    expect(multiline('abcdef', 4)).toEqual({ text: 'abcd', whole: 6, cut: true, escaped: 0 });
    expect(multiline('ab\u0007cd', 5)).toMatchObject({ text: 'ab', cut: true });
    expect(multiline('a😀b', 2)).toMatchObject({ text: 'a', cut: true });
  });

  it('escapes line breaks too when the text must stay on one line', () => {
    expect(shownLine({ text: 'a\nb\tc', maxChars: 50 }).text).toBe('a⟦U+000A⟧b⟦U+0009⟧c');
  });

  it('never throws on text far beyond its bound', () => {
    const shown = multiline('\u0000'.repeat(200_000), 100);

    expect(shown.cut).toBe(true);
    expect(shown.text.length).toBeLessThanOrEqual(100);
  });
});

describe('shownNotes', () => {
  it('says nothing for text shown as it is', () => {
    expect(shownNotes({ shown: multiline('plain'), what: 'command' })).toEqual([]);
  });

  it('says a cut and the escapes, each once', () => {
    expect(shownNotes({ shown: multiline('abcdefghij', 6), what: 'command' })).toEqual([
      'The command is cut: 6 of 10 characters are shown.',
    ]);
    expect(shownNotes({ shown: multiline('a\u200bb\u200bc'), what: 'command' })).toEqual([
      '2 special characters in the command are shown as ⟦U+code⟧.',
    ]);
  });
});
