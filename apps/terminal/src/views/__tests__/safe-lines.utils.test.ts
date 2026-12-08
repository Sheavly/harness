import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { cutLine, terminalBlock, terminalLine, terminalRows } from '../safe-lines.utils.js';
import { widthClassOf } from '../width-class.utils.js';

describe('widthClassOf', () => {
  it.each([
    [1, 'narrow'],
    [59, 'narrow'],
    [60, 'medium'],
    [119, 'medium'],
    [120, 'wide'],
    [300, 'wide'],
  ] as const)('is %i columns → %s', (columns, widthClass) => {
    expect(widthClassOf(columns)).toBe(widthClass);
  });
});

describe('the safe-line helpers', () => {
  it('shows a lone surrogate, which plainTerminalText leaves, as a visible mark', () => {
    expect(terminalBlock('a\uD800b\uDC00c')).toBe('a\uFFFDb\uFFFDc');
    expect(terminalBlock('😀')).toBe('😀');
  });

  it('keeps line breaks in a block and makes a line of them', () => {
    expect(terminalBlock('a\nb\tc')).toBe('a\nb\tc');
    expect(terminalLine('  a\n\n b\t\tc ')).toBe('a b c');
  });

  it('turns tabs into spaces and splits rows', () => {
    expect(terminalRows('a\tb\r\nc')).toEqual(['a    b', 'c']);
  });

  it('shows what draws blank or as another character as a code, so it cannot pad a row', () => {
    const codes: [string, string][] = [
      ['\u3164', '\\u3164'],
      ['\u115F', '\\u115f'],
      ['\u1160', '\\u1160'],
      ['\uFFA0', '\\uffa0'],
      ['\u2800', '\\u2800'],
      ['\u034F', '\\u034f'],
      ['\u17B4', '\\u17b4'],
      ['\uE000', '\\ue000'],
      ['\u0378', '\\u0378'],
      ['\uFE00', '\\ufe00'],
      ['\u180B', '\\u180b'],
      ['\u{F0000}', '\\u{f0000}'],
      ['\u{E0100}', '\\u{e0100}'],
      ['\u{E0041}', '\\udb40\\udc41'],
    ];

    for (const [character, shown] of codes) {
      expect(terminalBlock(`a${character}b`), shown).toBe(`a${shown}b`);
      expect(terminalLine(`a${character}b`), shown).toBe(`a${shown}b`);
      expect(terminalRows(`a${character}b`), shown).toEqual([`a${shown}b`]);
    }
  });

  it('turns every space separator but the ASCII space into one space, in a block, a line and rows', () => {
    const spaces = '\u00A0\u1680\u2000\u2001\u200A\u202F\u205F\u3000';

    expect(terminalBlock(`a${spaces}b`)).toBe(`a${' '.repeat(spaces.length)}b`);
    expect(terminalRows(`a\u00A0\u3000b\nc\u3000d`)).toEqual(['a  b', 'c d']);
    expect(terminalLine(`a${spaces}b`)).toBe('a b');
  });

  it('keeps the emoji and text presentation selectors and a skin tone, and shows a joiner as a code', () => {
    expect(terminalBlock('❤\uFE0F')).toBe('❤\uFE0F');
    expect(terminalBlock('❤\uFE0E')).toBe('❤\uFE0E');
    expect(terminalBlock('👍🏽')).toBe('👍🏽');
    expect(terminalBlock('👨\u200D👩')).toBe('👨\\u200d👩');
  });

  it('keeps ordinary accented text, Devanagari, Thai and Arabic marks up to two a base', () => {
    const texts = [
      'e\u0301 cafe\u0301',
      'हिन्दी कि',
      'ภาษาไทย ที่',
      'مَرْحَباً سَلامٌ',
      'ᄒ\u1161\u11AB',
      'a\u0301\u0302',
    ];

    for (const text of texts) expect(terminalBlock(text), text).toBe(text);
  });

  it('cuts the combining characters past two a base to one …', () => {
    expect(terminalBlock('a\u0301\u0302\u0303')).toBe('a\u0301\u0302…');
    expect(terminalBlock(`a${'\u0301'.repeat(3000)}b`)).toBe('a\u0301\u0301…b');
    expect(terminalBlock('\u0301'.repeat(50))).toBe('\u0301\u0301…');
    expect(terminalBlock(`x${'\u1161'.repeat(100)}`)).toBe('x\u1161\u1161…');
    expect(terminalBlock(`x${'\u{1F3FD}'.repeat(100)}`)).toBe('x\u{1F3FD}\u{1F3FD}…');
  });

  it('draws the review’s padding as codes: no row is blank-looking and none is wider than its columns', () => {
    for (const filler of ['\u3164', '\u2800', '\u00A0', '\u3000']) {
      for (const columns of [10, 20, 80]) {
        const line = cutLine({ text: `${filler.repeat(40)}x`, columns });

        expect(visibleWidth(line), `${columns} ${JSON.stringify(filler)}`).toBeLessThanOrEqual(
          columns,
        );
        expect(line).not.toMatch(/^\s*$/);
      }
    }
  });

  it('cuts one base and 3,000 marks to a short row', () => {
    const line = cutLine({ text: `a${'\u0301'.repeat(3000)}`, columns: 10 });

    expect(line).toBe('a\u0301\u0301…');
    expect(Array.from(line).length).toBeLessThanOrEqual(10 * 3);
  });

  it('does the work of a hostile string in time, and no row is wider than its columns', () => {
    const hostile = [
      `a${'\u0301'.repeat(100_000)}`,
      '\u3164'.repeat(100_000),
      'a\u0301\u3164\u2800\u00A0\uE000'.repeat(20_000),
      '\u{1F3FD}'.repeat(100_000),
      '\u0301\u200D'.repeat(50_000),
    ];
    const started = performance.now();

    for (const text of hostile) {
      expect(visibleWidth(cutLine({ text, columns: 10 }))).toBeLessThanOrEqual(10);
      terminalBlock(text);
      terminalLine(text);
      terminalRows(text);
    }

    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('cuts a line with … to the columns, wide characters counted by cells', () => {
    expect(cutLine({ text: 'abcdefghij', columns: 5 })).toBe('abcd…');
    expect(visibleWidth(cutLine({ text: '日本語日本語', columns: 7 }))).toBeLessThanOrEqual(7);
    expect(cutLine({ text: 'short', columns: 20 })).toBe('short');
  });
});
