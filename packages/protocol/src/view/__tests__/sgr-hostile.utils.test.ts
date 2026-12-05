import { describe, expect, it } from 'vitest';
import { MAX_LOG_LINE_RUNS } from '../component.constants.js';
import { sgrToRuns } from '../sgr.utils.js';
import { MAX_INLINE_RUNS, MAX_RUN_TEXT_CHARS } from '../view.constants.js';
import { runSchema } from '../view.validator.js';
import type { SgrMode } from '../sgr.types.js';
import type { ViewRun } from '../view.types.js';

const MODES: SgrMode[] = ['sgr', 'strip'];
const textOf = (runs: ViewRun[]): string => runs.map((run) => run.text).join('');

describe('sgrToRuns line cut at 4,000', () => {
  it('keeps exactly 4,000 characters untouched', () => {
    const runs = sgrToRuns({ text: 'a'.repeat(4000), mode: 'sgr' });

    expect(textOf(runs)).toBe('a'.repeat(4000));
  });

  it('cuts 4,001 characters to 3,999 and an ellipsis', () => {
    const runs = sgrToRuns({ text: 'a'.repeat(4001), mode: 'sgr' });

    expect(textOf(runs)).toBe(`${'a'.repeat(3999)}…`);
  });

  it('cuts the visible text, not the escapes', () => {
    const text = `${'\u001b[31m'.repeat(1000)}${'a'.repeat(4000)}`;

    expect(textOf(sgrToRuns({ text, mode: 'sgr' }))).toBe('a'.repeat(4000));
  });

  it('cuts inside a styled run and keeps its style on the ellipsis', () => {
    const text = `\u001b[31m${'a'.repeat(3000)}\u001b[32m${'b'.repeat(2000)}`;
    const runs = sgrToRuns({ text, mode: 'sgr' });

    expect(runs.map((run) => [run.tone, run.text.length])).toEqual([
      ['danger', 2000],
      ['danger', 1000],
      ['success', 1000],
    ]);
    expect(runs[2]?.text).toBe(`${'b'.repeat(999)}…`);
  });

  it('does not split a surrogate pair at the cut', () => {
    const runs = sgrToRuns({ text: `${'a'.repeat(3998)}😀b`, mode: 'strip' });

    expect(textOf(runs)).toBe(`${'a'.repeat(3998)}…`);
  });

  it('cuts in strip mode too', () => {
    expect(textOf(sgrToRuns({ text: 'a'.repeat(5000), mode: 'strip' }))).toBe(
      `${'a'.repeat(3999)}…`,
    );
  });
});

describe('sgrToRuns run cap of 2,000', () => {
  it.each(MODES)('splits 2,500 characters into 2,000 and 500 in %s mode', (mode) => {
    const runs = sgrToRuns({ text: 'a'.repeat(2500), mode });

    expect(runs.map((run) => run.text.length)).toEqual([2000, 500]);
  });

  it('keeps 2,000 characters in one run', () => {
    expect(sgrToRuns({ text: 'a'.repeat(2000), mode: 'sgr' })).toHaveLength(1);
  });

  it('splits styled text and keeps the style on each chunk', () => {
    const runs = sgrToRuns({ text: `\u001b[1;31m${'a'.repeat(2001)}`, mode: 'sgr' });

    expect(runs).toEqual([
      { text: 'a'.repeat(2000), tone: 'danger', strong: true },
      { text: 'a', tone: 'danger', strong: true },
    ]);
  });

  it('does not split a surrogate pair at a chunk boundary', () => {
    const runs = sgrToRuns({ text: `${'a'.repeat(1999)}😀${'b'.repeat(10)}`, mode: 'sgr' });

    expect(runs).toEqual([{ text: 'a'.repeat(1999) }, { text: `😀${'b'.repeat(10)}` }]);
  });

  it('replaces a lone surrogate with U+FFFD without throwing', () => {
    expect(sgrToRuns({ text: 'a\ud800b', mode: 'sgr' })).toEqual([{ text: 'a\ufffdb' }]);
  });
});

describe('sgrToRuns run count', () => {
  const alternating = (pairs: number) => '\u001b[1mx\u001b[0my'.repeat(pairs);

  it('merges the runs past the cap into the last one, so the text stays whole', () => {
    const runs = sgrToRuns({ text: alternating(2000), mode: 'sgr' });

    expect(runs.length).toBeLessThanOrEqual(MAX_LOG_LINE_RUNS);
    expect(textOf(runs)).toBe('xy'.repeat(2000));
    expect(runs.every((run) => run.text.length <= MAX_RUN_TEXT_CHARS)).toBe(true);
  });

  it('keeps the first runs as they are and the last run’s tone on the merged tail', () => {
    const text = '\u001b[31ma\u001b[32mb\u001b[33mc\u001b[34md\u001b[35me';
    const runs = sgrToRuns({ text, mode: 'sgr', maxRuns: 4 });

    expect(runs).toEqual([
      { text: 'a', tone: 'danger' },
      { text: 'b', tone: 'success' },
      { text: 'cde', tone: 'accent' },
    ]);
  });

  it('takes the cap of the field it is written into', () => {
    const runs = sgrToRuns({ text: alternating(500), mode: 'sgr', maxRuns: MAX_INLINE_RUNS });

    expect(runs).toHaveLength(MAX_INLINE_RUNS - 2 + 1);
    expect(textOf(runs)).toBe('xy'.repeat(500));
  });

  it('fits the cap even when the kept and the merged text are long', () => {
    const text = `\u001b[31m${'a'.repeat(2500)}\u001b[32m${'b'.repeat(1400)}\u001b[1mc\u001b[0md`;
    const runs = sgrToRuns({ text, mode: 'sgr', maxRuns: 3 });

    expect(runs.length).toBeLessThanOrEqual(3);
    expect(textOf(runs)).toBe(`${'a'.repeat(2500)}${'b'.repeat(1400)}cd`);
  });

  it('leaves a line under the cap untouched', () => {
    expect(sgrToRuns({ text: alternating(10), mode: 'sgr' })).toHaveLength(20);
  });

  it.each(MODES)('wire-valid in %s mode for 4,000 alternating styles', (mode) => {
    const runs = sgrToRuns({ text: alternating(2000), mode });

    expect(runs.every((run) => runSchema.safeParse(run).success)).toBe(true);
    expect(runs.length).toBeLessThanOrEqual(MAX_LOG_LINE_RUNS);
  });
});

describe('sgrToRuns output is valid wire data', () => {
  const inputs = [
    '\u001b[1;3;31mx\u001b[0my',
    'a'.repeat(6000),
    `\u001b[32m${'é'.repeat(4500)}`,
    '\u001b]8;;https://evil.example/\u0007label\u001b]8;;\u0007',
    '\u001b[38;5;1m\u001b[48;2;1;2;3mx',
  ];

  it.each(inputs.flatMap((text) => MODES.map((mode) => ({ text, mode }))))(
    'parses every run with runSchema ($mode, $text.length chars)',
    ({ text, mode }) => {
      for (const run of sgrToRuns({ text, mode })) {
        expect(runSchema.safeParse(run).success).toBe(true);
        expect(
          Object.keys(run).every((key) => ['text', 'tone', 'strong', 'em'].includes(key)),
        ).toBe(true);
      }
    },
  );
});

describe('sgrToRuns never leaves a control in the text', () => {
  const HOSTILE = [
    '\u001b[2J\u001b[H',
    '\u001b]52;c;SGVsbG8=\u0007',
    '\u001b]52;c;SGVsbG8=\u001b\\',
    '\u001b]8;;https://evil.example/\u0007x\u001b]8;;\u0007',
    '\u001bPqdata\u001b\\',
    '\u001bXjunk\u001b\\',
    '\u001b^junk\u001b\\',
    '\u001b_junk\u001b\\',
    '\u001b[',
    '\u001b]',
    '\u001b',
    '\u001b\u001b\u001b[31m',
    '\u001b[1;',
    '\u009b31m\u0085\u0080',
    'a\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b',
    '\u000b\f\n\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001c\u001d\u001e\u001f',
    '\u007f\u007f\u007f',
    '\u202eevil\u202c',
    '\u2066\u2067\u2068\u2069',
    '\u200b\u2060\ufeff\u200e\u200f\u061c',
    '\u202a\u202b\u202d',
    '\r\r\rabc\r',
    '\u001b[31m\u001b[?25l\u001b[1;31H\u001b[38;5;1m',
    '\u001b(B\u001b)0\u001b#8\u001b=\u001b>',
    '\u001b[1 m\u001b[<1m\u001b[>1m\u001b[=1m',
    '\u001b]0;title\u001b[31mred\u0007',
    '\u001b\u0007\u001b\n\u001b\r',
    '\ud800\udc00 \ud800 \udc00',
    'a\u{e0041}\u{e0042}b\u00ad\u180e\u2061\u2062\u2063\u2064\u206a\u206f\ufff9\ufffb\u034f',
    '\u3164\u115f\u1160\uffa0\u2028\u2029\u{e0100}',
    '\u001b[;;;;;;;;;;m\u001b[::::m\u001b[99999999999m',
    'line\u001b[0K\r\n',
  ];
  const forbidden = (code: number): boolean =>
    code <= 0x08 ||
    (code >= 0x0a && code <= 0x1f) ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0xd800 && code <= 0xdfff);
  const isKeptFormat = (character: string): boolean =>
    character === '\u200c' || character === '\u200d';

  it.each(HOSTILE.flatMap((text) => MODES.map((mode) => ({ text, mode }))))(
    'removes controls, escapes, format characters and lone surrogates ($mode)',
    ({ text, mode }) => {
      const out = textOf(sgrToRuns({ text, mode }));

      for (const character of out) {
        const code = character.codePointAt(0) ?? 0;

        // A surrogate code unit is only allowed as part of a pair, which `for..of` yields whole.
        expect(character.length === 2 ? false : forbidden(code)).toBe(false);
        expect(/\p{Cf}/u.test(character) && !isKeptFormat(character)).toBe(false);
      }
    },
  );
});

describe('sgrToRuns on pathological input', () => {
  const SIZE = 1_000_000;
  const PATHOLOGICAL: { name: string; text: string }[] = [
    { name: 'unterminated CSI introducers', text: '\u001b['.repeat(SIZE / 2) },
    { name: 'unterminated OSC', text: `\u001b]${'x'.repeat(SIZE)}` },
    { name: 'unterminated DCS', text: `\u001bP${'x'.repeat(SIZE)}` },
    { name: 'repeated ESC[1;', text: '\u001b[1;'.repeat(SIZE / 4) },
    { name: 'one SGR with a million separators', text: `\u001b[${';'.repeat(SIZE)}m` },
    { name: 'one SGR with a million digits', text: `\u001b[${'1'.repeat(SIZE)}m` },
    { name: 'carriage returns', text: '\r'.repeat(SIZE / 2) },
    { name: 'carriage returns between letters', text: 'a\r'.repeat(SIZE / 2) },
    { name: 'alternating colour and char', text: '\u001b[31ma\u001b[32mb'.repeat(SIZE / 10) },
    { name: 'lone high surrogates', text: '\ud800'.repeat(SIZE) },
    { name: 'plain text', text: 'a'.repeat(SIZE) },
    { name: 'ESC ESC', text: '\u001b'.repeat(SIZE) },
  ];

  it.each(PATHOLOGICAL.flatMap((item) => MODES.map((mode) => ({ ...item, mode }))))(
    '$name is cut to the line cap and the run cap in $mode mode',
    ({ text, mode }) => {
      // Time is not asserted: a quadratic scan of a million units would never end under vitest's
      // own timeout, which is the guard here; the bounds below are exact.
      const runs = sgrToRuns({ text, mode });

      expect(textOf(runs).length).toBeLessThanOrEqual(4000);
      expect(runs.length).toBeLessThanOrEqual(MAX_LOG_LINE_RUNS);
    },
  );
});
