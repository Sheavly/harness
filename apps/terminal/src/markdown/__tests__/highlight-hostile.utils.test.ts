import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { defaultPalette } from '../../theme/palette.utils.js';
import { HIGHLIGHT_BLOCK_MAX, HIGHLIGHT_LINE_MAX } from '../highlight.constants.js';
import { escapeCodeLine, highlightCode } from '../highlight-code.utils.js';
import { createCodePaint } from '../markdown-theme.utils.js';
import { recordingPaint } from '../testing/code-paint.fake.js';
import { strayControls, withoutSgr } from '../testing/terminal-escapes.fake.js';

const LANGUAGES = ['ts', 'tsx', 'js', 'css', 'scss', 'json', 'jsonc', 'sh', 'python', 'go', 'rust'];

/** Inputs that make a naive highlighter backtrack, loop or grow without bound. */
const ADVERSARIAL: [string, string][] = [
  ['1 MB of backslashes', '\\'.repeat(1_000_000)],
  ['1 MB of /*', '/*'.repeat(500_000)],
  ['1 MB of ${', '${'.repeat(500_000)],
  ['1 MB of ((((', '('.repeat(1_000_000)],
  ['an unterminated template', `\`${'a ${b '.repeat(100_000)}`],
  ['an unterminated regex', `x = /${'[a\\/'.repeat(100_000)}`],
  ['regex starts everywhere', '= /a'.repeat(200_000)],
  ['100,000 <', '<'.repeat(100_000)],
  ['100,000 JSX openers', '<a '.repeat(100_000)],
  ['nested JSX and braces', '<A>{<B>{'.repeat(50_000)],
  ['a 1 MB single line', 'a'.repeat(1_000_000)],
  ['1 MB of quotes', '"\''.repeat(500_000)],
  ['1 MB of [ and {', '[{'.repeat(500_000)],
  ['css url( and --', 'url(--'.repeat(150_000)],
  ['css digits and exponents', '1e+'.repeat(300_000)],
  ['css hashes and bangs', '#!@$'.repeat(250_000)],
  ['many short lines', '/*\n'.repeat(100_000)],
  ['many template lines', '`${\n'.repeat(60_000)],
];

/** The text of `lines` with the recording paint's tags taken out. */
const untagged = (text: string): string => text.replace(/<\/?[a-z]+>/g, '');

describe('the highlighter on adversarial input', () => {
  it.each(ADVERSARIAL)('%s: every step takes a character and the text is kept', (_name, code) => {
    for (const lang of LANGUAGES) {
      const { paint, calls } = recordingPaint();
      const lines = highlightCode({ code, lang, paint });
      const painted = lines.reduce((sum, line) => sum + line.length, 0);
      const pieces = calls.reduce((sum, [, text]) => sum + text.length, 0);

      // A piece is never empty, so the scan advanced with every piece it made.
      expect(calls.every(([, text]) => text.length > 0)).toBe(true);
      // Painting adds the tags and nothing else: the text, escaped, is what is left.
      expect(lines.map(untagged)).toEqual(code.split('\n').map(escapeCodeLine));
      // Output is bounded by the input and a constant per piece, never more than that.
      expect(painted).toBeLessThanOrEqual(code.length * 7 + calls.length * 24 + 64);
      // Only what is inside the bounds is read (an escape is at most six characters long).
      expect(pieces).toBeLessThanOrEqual((HIGHLIGHT_BLOCK_MAX + HIGHLIGHT_LINE_MAX) * 6);
    }
  });

  it('reads no further than the block bound: later lines are drawn plain', () => {
    const lines = highlightCode({
      code: 'const a = 1;\n'.repeat(HIGHLIGHT_BLOCK_MAX / 10),
      lang: 'ts',
      paint: recordingPaint().paint,
    });

    expect(lines[0]).toContain('<keyword>');
    // The last line is the empty one after the final newline.
    expect(lines.at(-2)).toBe('const a = 1;');
  });

  it('reads no further than the line bound: the rest of a long line is drawn plain', () => {
    const [line = ''] = highlightCode({
      code: `a = 1;${' '.repeat(HIGHLIGHT_LINE_MAX)}const b = 2;`,
      lang: 'ts',
      paint: recordingPaint().paint,
    });

    expect(line).toContain('<number>1</number>');
    expect(line).not.toContain('<keyword>');
    expect(untagged(line)).toBe(`a = 1;${' '.repeat(HIGHLIGHT_LINE_MAX)}const b = 2;`);
  });

  it('does not throw on a lone surrogate, a NUL, a 10 MB string or an unknown language', () => {
    for (const lang of [...LANGUAGES, 'cobol', undefined]) {
      const paint = recordingPaint().paint;

      expect(() => highlightCode({ code: 'a\ud83db "\u0000" \udc00', lang, paint })).not.toThrow();
      expect(() =>
        highlightCode({ code: `x = "${'a'.repeat(10_000_000)}"`, lang, paint }),
      ).not.toThrow();
    }

    const [line = ''] = highlightCode({
      code: 'x = "\ud83d" + \u0000',
      lang: 'ts',
      paint: recordingPaint().paint,
    });

    expect(line.isWellFormed()).toBe(true);
    expect(line).toContain('\\u0000');
  });

  it('cuts a line at the bound without splitting a surrogate pair', () => {
    const [line = ''] = highlightCode({
      code: `${'a'.repeat(HIGHLIGHT_LINE_MAX - 1)}😀 const`,
      lang: 'ts',
      paint: recordingPaint().paint,
    });

    expect(line.isWellFormed()).toBe(true);
    expect(line).toContain('😀');
  });
});

describe('escaping comes first', () => {
  const payload = 'a\u001b]52;c;Zm9v\u0007\u009d52;c\u009c\u202e\u2066\u0000\u001b[31mred\u007f b';
  const cases: [string, string, string][] = [
    ['a string', 'ts', `x = "${payload}";`],
    ['a comment', 'ts', `x = 1; // ${payload}`],
    ['a block comment', 'js', `/* ${payload} */`],
    ['a template literal', 'ts', `x = \`${payload} \${${payload}}\`;`],
    ['a regular expression', 'ts', `x = /${payload}/g;`],
    ['a JSX tag and text', 'tsx', `x = <A b="${payload}">${payload}</A>;`],
    ['a CSS value', 'css', `a { content: ${payload}; color: red${payload} }`],
    ['a CSS selector and url', 'scss', `.a${payload} { b: url(${payload}) }`],
    ['a JSON key', 'json', `{"${payload}": "${payload}"}`],
    ['shell and python', 'sh', `echo ${payload} # ${payload}`],
    ['an unknown language', 'cobol', payload],
  ];

  it.each(cases)('%s: only the colour codes are escapes in what is drawn', (_name, lang, code) => {
    const lines = highlightCode({ code, lang, paint: createCodePaint(defaultPalette) });
    const drawn = lines.join('\n');
    // The palette's own styling: `ESC [ digits m`. Nothing else may be an escape.
    const withoutStyle = withoutSgr({ text: drawn });

    // No control, C1 or bidi character is left, newlines between lines aside.
    expect(strayControls(withoutStyle)).toEqual([]);
    expect(stripVTControlCharacters(drawn)).toBe(withoutStyle);
    expect(withoutStyle).toContain('\\u001b');
    expect(withoutStyle).toContain('\\u0007');
    expect(withoutStyle).toContain('\\u202e');
  });

  it('escapes a tab as spaces and keeps the code otherwise as written', () => {
    expect(escapeCodeLine('\ta\u001b[0m')).toBe('  a\\u001b[0m');
    expect(escapeCodeLine(escapeCodeLine('\u0007'))).toBe('\\u0007');
  });
});
