import { visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { CodeFence } from '../code-fence.service.js';
import { fenceRule } from '../fence-rule.utils.js';

const plain = (lines: string[]): string[] => lines.map((line) => stripVTControlCharacters(line));

describe('CodeFence', () => {
  it('opens with a rule that names the language, indents the code and prints no closing fence', () => {
    const fence = new CodeFence({ info: 'ts title="a"', width: 40, plain: false });

    expect(plain(fence.open())).toEqual(['── ts ──────────────────────────']);
    expect(plain(fence.line('const a = 1;'))).toEqual(['  const a = 1;']);
    expect(plain(fence.line(''))).toEqual(['']);
    expect(fence.close()).toEqual([]);
  });

  it('draws a rule with no label for a block with no language, within a narrow width', () => {
    expect(plain(new CodeFence({ info: '', width: 40, plain: false }).open())).toEqual([
      '────────────────────────────────',
    ]);
    expect(plain(new CodeFence({ info: 'ts', width: 10, plain: false }).open())).toEqual([
      '── ts ────',
    ]);
  });

  it('cuts a long language tag with an ellipsis', () => {
    const [rule = ''] = plain(
      new CodeFence({ info: 'x'.repeat(60), width: 80, plain: true }).open(),
    );

    expect(rule).toContain('…');
    expect(rule.length).toBeLessThanOrEqual(32);
  });

  it.each([1, 2, 3, 5, 6, 8, 10, 16, 20, 32, 40])(
    'never draws a rule wider than %i columns, with or without a language',
    (width) => {
      for (const info of ['', 'ts', 'typescript', 'x'.repeat(60), '日本語日本語日本語']) {
        const [rule = ''] = plain(new CodeFence({ info, width, plain: true }).open());

        expect(visibleWidth(rule)).toBeLessThanOrEqual(width);
        expect(rule.length).toBeGreaterThan(0);
      }
    },
  );

  it('draws the rule of a narrow width without cutting the label mid-word: whole, with …, or none', () => {
    const rule = (width: number) =>
      plain(new CodeFence({ info: 'typescript', width, plain: true }).open());

    expect(rule(5)).toEqual(['─────']);
    expect(rule(8)).toEqual(['── t… ──']);
    expect(rule(12)).toEqual(['── types… ──']);
  });

  it.each([
    ['an escape', 'a\u001b[31mred'],
    ['an OSC 52', '\u001b]52;c;Zm9v\u0007x'],
    ['an OSC 8 link', '\u001b]8;;https://evil.test\u0007x\u001b]8;;\u0007'],
    ['a C1 OSC', 'a\u009d52;c;Zm9v\u009cx'],
    ['bidi controls', 'a\u202eb\u2066c'],
    ['a 10 KB tag', 'x'.repeat(10_000)],
    ['wide characters at the cut', '日'.repeat(30)],
    ['a lone surrogate', 'a\ud83db'],
  ])('shows a language tag with %s as visible text, in a rule within the width', (_name, tag) => {
    for (const width of [10, 40, 80]) {
      const [rule = ''] = new CodeFence({ info: tag, width, plain: true }).open();

      // No control character survives: every one is a `\u…` code; none can reach the terminal.
      expect(rule).not.toMatch(/[\p{Cc}\p{Cf}]/u);
      expect(rule.isWellFormed()).toBe(true);
      expect(visibleWidth(rule)).toBeLessThanOrEqual(Math.min(width, 32));
    }
  });

  it('escapes a tag in the rule itself, whatever the caller did', () => {
    const rule = fenceRule({ tag: '\u001b]52;c;Zm9v\u0007', width: 80 });

    expect(rule).toContain('\\u001b]52;c;');
    expect(rule).not.toContain('\u001b');
    expect(rule).not.toContain('\u0007');
  });

  it('shows the rule dim in colour and as plain text without it', () => {
    const coloured = new CodeFence({ info: 'ts', width: 40, plain: false }).open()[0] ?? '';
    const plainRule = new CodeFence({ info: 'ts', width: 40, plain: true }).open()[0] ?? '';

    expect(coloured).toContain('\u001b[90m');
    expect(plainRule).toBe(stripVTControlCharacters(plainRule));
    expect(plainRule).toBe(stripVTControlCharacters(coloured));
  });

  it('colours the code of a known language, and carries a comment to the next line', () => {
    const fence = new CodeFence({ info: 'ts', width: 40, plain: false });
    const [first] = fence.line('/* a');
    const [second] = fence.line('b */ const');

    expect(first).not.toBe(stripVTControlCharacters(first ?? ''));
    expect(second).toContain('\u001b[3m');
    expect(plain(fence.line('x'))).toEqual(['  x']);
  });

  it('takes the colour of a string and a number from the palette it is given', () => {
    const line = 'const a = "b" + 1;';
    const standard = new CodeFence({ info: 'ts', width: 60, plain: false }).line(line)[0];
    const themed = new CodeFence({
      info: 'ts',
      width: 60,
      plain: false,
      palette: createPalette(THEMES.colorblind),
    }).line(line)[0];

    expect(standard).toContain('\u001b[32m"b"');
    expect(standard).toContain('\u001b[33m1');
    expect(themed).toContain('\u001b[94m"b"');
    expect(themed).toContain('\u001b[35m1');
    expect(themed).not.toContain('\u001b[32m');
    expect(stripVTControlCharacters(themed ?? '')).toBe(stripVTControlCharacters(standard ?? ''));
  });

  it('adds no escape codes when plain', () => {
    const fence = new CodeFence({ info: 'ts', width: 40, plain: true });
    const lines = [...fence.open(), ...fence.line('const a = "b"; // c'), ...fence.close()];

    expect(lines).toEqual(['── ts ──────────────────────────', '  const a = "b"; // c']);
  });

  it('wraps a long line within the width, keeping its indent on each part', () => {
    const fence = new CodeFence({ info: '', width: 12, plain: false });
    const lines = plain(fence.line('aaaa bbbb cccc dddd eeee'));

    expect(lines.length).toBeGreaterThan(1);

    for (const line of lines) {
      expect(line.startsWith('  ')).toBe(true);
      expect(line.length).toBeLessThanOrEqual(12);
    }
  });

  it('keeps the indentation of the code itself', () => {
    const fence = new CodeFence({ info: '', width: 40, plain: false });

    expect(fence.line('    deep')).toEqual(['      deep']);
  });
});
