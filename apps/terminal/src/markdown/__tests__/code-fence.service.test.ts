import { visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { CodeFence } from '../code-fence.service.js';
import { fenceRule } from '../fence-rule.utils.js';
import { strayControls, withoutSgr } from '../testing/terminal-escapes.fake.js';

const plain = (lines: string[]): string[] => lines.map((line) => stripVTControlCharacters(line));

/** A whole block drawn the way a stream does: the rule, each line as it arrives, the end. */
function draw(params: {
  info?: string;
  width?: number;
  plain?: boolean;
  lines: string[];
  palette?: ReturnType<typeof createPalette>;
}): string[] {
  const { info = 'ts', width = 40, lines, palette } = params;
  const fence = new CodeFence({
    info,
    width,
    plain: params.plain ?? false,
    ...(palette && { palette }),
  });

  return [...fence.open(), ...lines.flatMap((line) => fence.line(line)), ...fence.close()];
}

describe('CodeFence', () => {
  it('opens with a rule that names the language, indents the code by two spaces and prints no closing fence', () => {
    expect(plain(draw({ info: 'ts title="a"', lines: ['const a = 1;', '', 'b'] }))).toEqual([
      '── ts ──────────────────────────',
      '  const a = 1;',
      '',
      '  b',
    ]);
  });

  it('draws each line the moment it is given, never holds one back, and draws nothing at the end', () => {
    const fence = new CodeFence({ info: 'ts', width: 40, plain: true });

    expect(fence.line('one')).toEqual(['  one']);
    expect(fence.line('two')).toEqual(['  two']);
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

  it('shows the rule dim in colour and as plain text without it, the gutter being spaces', () => {
    const coloured = draw({ lines: ['a'] });
    const unstyled = draw({ lines: ['a'], plain: true });

    expect(coloured[0]).toContain('\u001b[90m');
    expect(coloured[1]?.startsWith('  ')).toBe(true);
    expect(unstyled).toEqual(plain(coloured));
    expect(unstyled.join('')).toBe(stripVTControlCharacters(unstyled.join('')));
  });

  it('colours the code of a known language, and carries a comment to the next line', () => {
    const rows = draw({ lines: ['/* a', 'b */ const', 'x'] });

    expect(rows[1]).not.toBe(stripVTControlCharacters(rows[1] ?? ''));
    expect(rows[2]).toContain('\u001b[3m');
    expect(plain(rows).slice(1)).toEqual(['  /* a', '  b */ const', '  x']);
  });

  it('takes the colour of a string and a number from the palette it is given', () => {
    const lines = ['const a = "b" + 1;'];
    const standard = draw({ width: 60, lines })[1];
    const themed = draw({ width: 60, lines, palette: createPalette(THEMES.colorblind) })[1];

    expect(standard).toContain('\u001b[32m"b"');
    expect(standard).toContain('\u001b[33m1');
    expect(themed).toContain('\u001b[94m"b"');
    expect(themed).toContain('\u001b[35m1');
    expect(themed).not.toContain('\u001b[32m');
    expect(stripVTControlCharacters(themed ?? '')).toBe(stripVTControlCharacters(standard ?? ''));
  });

  it('adds no escape codes when plain', () => {
    expect(draw({ plain: true, lines: ['const a = "b"; // c'] })).toEqual([
      '── ts ──────────────────────────',
      '  const a = "b"; // c',
    ]);
  });

  it('cuts a long line at the width with …, never wrapping it under the gutter', () => {
    const rows = plain(draw({ info: '', width: 12, lines: ['aaaa bbbb cccc dddd eeee', 'ok'] }));

    expect(rows.slice(1)).toEqual(['  aaaa bbbb…', '  ok']);
  });

  it('keeps the indentation of the code itself', () => {
    expect(plain(draw({ info: '', lines: ['    deep'] })).at(-1)).toBe('      deep');
  });

  it('shows a tab as two spaces, not as a tab stop that would break the cut', () => {
    expect(plain(draw({ info: '', lines: ['\ta'] })).at(-1)).toBe('    a');
  });

  it('escapes the code of any language, known or not', () => {
    for (const info of ['ts', 'css', 'cobol', '']) {
      const rows = draw({ info, lines: ['a\u001b]52;c;Zm9v\u0007b\u202e'] });
      const [, row = ''] = rows;
      const withoutStyle = withoutSgr({ text: row });

      expect(strayControls(withoutStyle)).toEqual([]);
      expect(withoutStyle).toContain('\\u001b]52;c;Zm9v\\u0007b\\u202e');
    }
  });
});
