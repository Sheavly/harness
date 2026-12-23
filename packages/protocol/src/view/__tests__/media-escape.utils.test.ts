import { describe, expect, it } from 'vitest';
import { isEscapeKey, textHoldsControl, textHoldsEscape } from '../media-escape.utils.js';

/** Every way a key event can say Escape, each by what it sets. */
const ESCAPE_SPELLINGS: [string, Parameters<typeof isEscapeKey>[0]][] = [
  ['key Escape', { key: 'Escape' }],
  ['key Esc (legacy)', { key: 'Esc' }],
  ['key in lower case', { key: 'escape' }],
  ['key in upper case', { key: 'ESCAPE' }],
  ['key in mixed case', { key: 'eScApE' }],
  ['key with a trailing space', { key: 'Escape ' }],
  ['key with a leading tab', { key: '\tEscape' }],
  ['key with a zero-width space inside', { key: 'Esc\u200Bape' }],
  ['key with a byte order mark', { key: '\uFEFFEscape' }],
  ['key with a NUL inside', { key: 'Esc\u0000ape' }],
  ['key in full-width letters', { key: 'Ｅｓｃａｐｅ' }],
  ['key that is the Escape character', { key: '\u001b' }],
  ['key holding the Escape character', { key: 'x\u001by' }],
  ['code Escape', { key: 'Unidentified', code: 'Escape' }],
  ['code in lower case', { key: 'a', code: 'escape' }],
  ['legacy key code 27', { key: 'Unidentified', legacyCode: 27 }],
  ['legacy key code "27"', { key: 'Unidentified', legacyCode: '27' }],
  ['legacy key code " 27 "', { key: 'Unidentified', legacyCode: ' 27 ' }],
  ['Control and [', { key: '[', ctrl: true }],
  ['Control and 3 (a terminal sends 0x1B)', { key: '3', ctrl: true }],
  ['Control and the BracketLeft code', { key: 'x', code: 'BracketLeft', ctrl: true }],
  ['Control and the Digit3 code', { key: 'x', code: 'Digit3', ctrl: true }],
  ['Escape with Shift held', { key: 'Escape', ctrl: false }],
];

describe('isEscapeKey: every spelling of Escape', () => {
  it.each(ESCAPE_SPELLINGS)('is Escape: %s', (_name, candidate) => {
    expect(isEscapeKey(candidate)).toBe(true);
  });

  it('does not depend on anything else a key event says', () => {
    for (const [, candidate] of ESCAPE_SPELLINGS) {
      expect(isEscapeKey({ ...candidate, ctrl: true })).toBe(true);
    }
  });
});

describe('isEscapeKey: what is not Escape', () => {
  it.each([
    ['a letter', { key: 'a', code: 'KeyA' }],
    ['Enter', { key: 'Enter', code: 'Enter' }],
    ['a bracket without Control', { key: '[', ctrl: false }],
    ['Control and another key', { key: ']', ctrl: true }],
    ['3 without Control', { key: '3', code: 'Digit3', ctrl: false }],
    ['Control and 4', { key: '4', code: 'Digit4', ctrl: true }],
    ['another legacy code', { legacyCode: 13 }],
    ['a longer word', { key: 'Escaped' }],
    ['a key that is not text', { key: 27 }],
    ['an object', { key: { toString: () => 'Escape' } }],
    ['nothing at all', {}],
  ])('is not Escape: %s', (_name, candidate) => {
    expect(isEscapeKey(candidate)).toBe(false);
  });

  it('is false for every printable ASCII key on its own', () => {
    for (let code = 0x20; code < 0x7f; code += 1) {
      expect(isEscapeKey({ key: String.fromCharCode(code) })).toBe(false);
    }
  });
});

describe('textHoldsControl', () => {
  it.each([
    ['a C0 control', 'a\u0007b'],
    ['a NUL', '\u0000'],
    ['the Escape character', '\u001b[31m'],
    ['DEL', 'a\u007f'],
    ['the first C1 control', '\u0080'],
    ['the single-byte CSI', '\u009b31m'],
    ['the single-byte OSC', '\u009d0;title'],
    ['the last C1 control', 'x\u009f'],
    ['a carriage return', 'a\r\nb'],
  ])('finds %s', (_name, text) => {
    expect(textHoldsControl(text)).toBe(true);
  });

  it.each([
    ['plain text', 'hello'],
    ['a tab and a line feed', 'a\tb\nc'],
    ['no-break space (U+00A0, just past the C1 range)', 'a\u00a0b'],
    ['non-Latin text', 'héllo ✓ 你好'],
  ])('lets through %s', (_name, text) => {
    expect(textHoldsControl(text)).toBe(false);
  });

  it('is false for what is not text', () => {
    expect(textHoldsControl(undefined)).toBe(false);
    expect(textHoldsControl(27)).toBe(false);
  });
});

describe('textHoldsEscape', () => {
  it('finds the Escape character anywhere in the text', () => {
    expect(textHoldsEscape('\u001b')).toBe(true);
    expect(textHoldsEscape('before\u001bafter')).toBe(true);
    expect(textHoldsEscape('\u001b[31mred')).toBe(true);
  });

  it('lets the word through: text is characters, not keys', () => {
    expect(textHoldsEscape('Escape')).toBe(false);
    expect(textHoldsEscape('esc')).toBe(false);
    expect(textHoldsEscape('')).toBe(false);
  });

  it('is false for what is not text', () => {
    expect(textHoldsEscape(27)).toBe(false);
    expect(textHoldsEscape(undefined)).toBe(false);
  });
});
