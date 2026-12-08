import { visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { CodeFence } from '../code-fence.service.js';
import { MarkdownStream } from '../markdown-stream.service.js';
import { sgrCodes, withoutSgr } from '../testing/terminal-escapes.fake.js';

const plain = (lines: string[]): string[] => lines.map((line) => stripVTControlCharacters(line));
const numbered = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `const v${index + 1} = ${index + 1};`);

function draw(params: {
  lines: string[];
  width?: number;
  plain?: boolean;
  theme?: keyof typeof THEMES;
  info?: string;
}): string[] {
  const { lines, width = 60, info = 'ts', theme = 'default' } = params;
  const fence = new CodeFence({
    info,
    width,
    plain: params.plain ?? false,
    palette: createPalette(THEMES[theme]),
  });

  return [...fence.open(), ...lines.flatMap((line) => fence.line(line)), ...fence.close()];
}

/** Which style each closing code ends: bold, italic, underline, strike-through. */
const CLOSES: Record<string, string> = { '22': '1', '23': '3', '24': '4', '29': '9' };

/** Applies one SGR code to the set of styles that are open. */
function applyCode(params: { open: Set<string>; code: string }): void {
  const { open, code } = params;

  if (code === '0' || code === '') open.clear();
  else if (code in CLOSES) open.delete(CLOSES[code] ?? '');
  else if (code === '39') open.delete('colour');
  else open.add(code.length === 2 && '39'.includes(code.charAt(0)) ? 'colour' : code);
}

/** The styles still open at the end of `row`: a style that bleeds would colour the next row. */
function openStyles(row: string): string[] {
  const open = new Set<string>();

  for (const code of sgrCodes(row).flatMap((codes) => codes.split(';'))) {
    applyCode({ open, code });
  }

  return [...open];
}

describe('the code block look', () => {
  it.each([20, 40, 60, 80, 120])(
    'is never wider than %i columns, in every mode and theme',
    (width) => {
      const long = `const veryLongName = "${'x'.repeat(300)}" + 日本語日本語日本語日本語日本語;`;
      const blocks = [numbered(3), numbered(30), Array.from({ length: 10 }, () => long)];
      const rows: string[] = [];

      for (const lines of blocks) {
        rows.push(...draw({ lines, width, theme: 'default' }));
        rows.push(...draw({ lines, width, theme: 'colorblind' }));
        rows.push(...draw({ lines, width, plain: true }));
      }

      expect(rows.length).toBeGreaterThan(100);

      for (const row of rows) {
        expect(visibleWidth(row)).toBeLessThanOrEqual(width);
        expect(row.isWellFormed()).toBe(true);
      }
    },
  );

  it.each([20, 40, 60, 80, 120])(
    'draws blocks of any length at %i columns, unnumbered',
    (width) => {
      const cut = (text: string, room: number) =>
        visibleWidth(text) > room ? `${text.slice(0, room - 1)}…` : text;

      for (const count of [2, 8, 9, 10]) {
        const rows = plain(draw({ lines: numbered(count), width })).slice(1);

        expect(rows).toHaveLength(count);
        expect(rows[0]).toBe(`  ${cut('const v1 = 1;', width - 2)}`);
        expect(rows.at(-1)).toBe(`  ${cut(`const v${count} = ${count};`, width - 2)}`);
      }
    },
  );

  it('draws every line formatted the moment it arrives: no line is held, none is repainted later', () => {
    for (const count of [3, 8, 9, 30]) {
      const fence = new CodeFence({ info: 'ts', width: 60, plain: false });
      const arrivals = numbered(count).map((line) => fence.line(line));

      expect(arrivals.map((rows) => rows.length)).toEqual(Array(count).fill(1));
      expect(fence.close()).toEqual([]);

      for (const [index, rows] of arrivals.entries()) {
        expect(rows[0]).toContain('\u001b[1mconst');
        expect(stripVTControlCharacters(rows[0] ?? '')).toBe(
          `  const v${index + 1} = ${index + 1};`,
        );
      }
    }
  });

  it('puts no number before the code, in colour or under NO_COLOR, on any line', () => {
    for (const isPlain of [false, true]) {
      const rows = draw({ lines: numbered(30), plain: isPlain });

      for (const row of rows.slice(1)) {
        expect(stripVTControlCharacters(row)).toMatch(/^ {2}const v\d+ = \d+;$/);
      }

      if (isPlain) expect(rows.join('\n')).toBe(stripVTControlCharacters(rows.join('\n')));
    }
  });

  it('cuts a wide row with …, closes the style it cut through, and leaves none open for the next row', () => {
    const rows = draw({
      width: 30,
      lines: [`const s = "${'word '.repeat(20)}"; // ${'tail '.repeat(20)}`, 'let x = 1;'],
    });

    for (const row of rows) expect(openStyles(row)).toEqual([]);

    expect(stripVTControlCharacters(rows[1] ?? '').endsWith('…')).toBe(true);
    expect(visibleWidth(rows[1] ?? '')).toBeLessThanOrEqual(30);
    expect(rows[2]).toContain('\u001b[1mlet');
  });

  it('cuts a wide character and a surrogate pair whole, never through', () => {
    for (const text of ['日'.repeat(40), '😀'.repeat(40), 'a😀日'.repeat(20)]) {
      for (const width of [20, 21, 25]) {
        const [, row = ''] = draw({ info: '', width, lines: [text] });

        expect(row.isWellFormed()).toBe(true);
        expect(visibleWidth(row)).toBeLessThanOrEqual(width);
        expect(stripVTControlCharacters(row).endsWith('…')).toBe(true);
      }
    }
  });

  it('tells every token class apart without colour, in the colourblind theme too', () => {
    const code = ['const n: Foo = 1; // note', 'const s = "text" + /re/g;'];

    for (const theme of ['default', 'colorblind'] as const) {
      const [, first = '', second = ''] = draw({ lines: code, theme });
      // What is left when the theme's colours are removed: bold, italic and underline.
      const withoutColour = (row: string) =>
        withoutSgr({ text: row, drop: (codes) => /^(3\d|9\d)$/.test(codes) });

      expect(withoutColour(first)).toContain('\u001b[1mconst\u001b[22m');
      expect(withoutColour(first)).toContain('\u001b[4mFoo\u001b[24m');
      expect(withoutColour(first)).toContain('\u001b[3m// note\u001b[23m');
      expect(stripVTControlCharacters(second)).toContain('"text"');
      expect(stripVTControlCharacters(second)).toContain('/re/g');
    }
  });

  it('draws the same text in every theme', () => {
    const colour = plain(draw({ lines: numbered(12), theme: 'default' }));
    const blind = plain(draw({ lines: numbered(12), theme: 'colorblind' }));
    const none = draw({ lines: numbered(12), plain: true });

    expect(blind).toEqual(colour);
    expect(none).toEqual(colour);
  });

  it('stops reading for colour past the block bound and keeps drawing, plain', () => {
    const fence = new CodeFence({ info: 'ts', width: 60, plain: false });
    const rows = Array.from({ length: 6_000 }, () => fence.line('const a = 1; // x')).flat();

    expect(rows[0]).toContain('\u001b[1mconst');
    expect(rows.at(-1)).toBe('  const a = 1; // x');
  });
});

describe('a code block in a stream', () => {
  const stream = (width = 60) =>
    new MarkdownStream({
      render: (markdown) => markdown.split('\n'),
      drawFence: (info) => new CodeFence({ info, width, plain: true }),
    });

  it('draws a fence that arrives in pieces once, and the same as when it arrives whole', () => {
    const whole = stream().push('```ts\nconst a = 1;\nlet b;\n```\n');
    const pieces = stream();
    const drawn = ['``', '`ts', '\nconst a', ' = 1;\nlet', ' b;\n``', '`\n']
      .map((piece) => pieces.push(piece))
      .join('');

    expect(drawn).toBe(whole);
    expect(whole).toBe('── ts ──────────────────────────\n  const a = 1;\n  let b;\n');
    expect(drawn.match(/── ts/g)).toHaveLength(1);
  });

  it('shows only the line being written in the pending text; finished lines are drawn', () => {
    const markdown = stream();

    expect(markdown.push('```ts\none\ntwo\nthr')).toBe(
      '── ts ──────────────────────────\n  one\n  two\n',
    );
    expect(markdown.pending).toBe('thr');
    expect(markdown.push('ee\n')).toBe('  three\n');
    expect(markdown.pending).toBe('');
    expect(markdown.push('```\n')).toBe('');
  });

  it('draws what a pause or a flush interrupts with nothing left to draw, and continues as code', () => {
    const markdown = stream();

    expect(markdown.push('```ts\na\nb\n')).toContain('  a\n  b\n');
    expect(markdown.pause()).toBe('');
    expect(markdown.push('c\n')).toBe('── ts ──────────────────────────\n  c\n');
  });

  it.each([3, 8, 9, 30])(
    'has every completed line of a %i-line block drawn, formatted, after each delta',
    (count) => {
      const markdown = new MarkdownStream({
        render: (text) => text.split('\n'),
        drawFence: (info) => new CodeFence({ info, width: 60, plain: false }),
      });
      const lines = numbered(count);
      const drawn: string[] = [];

      drawn.push(markdown.push('```ts\n'));

      for (const [index, line] of lines.entries()) {
        const middle = Math.floor(line.length / 2);

        drawn.push(markdown.push(line.slice(0, middle)));
        // Mid-line: the lines before it are drawn and the half line is the only text pending.
        expect(markdown.pending).toBe(line.slice(0, middle));
        expect(plain(drawn.join('').split('\n').slice(1, -1))).toEqual(
          lines.slice(0, index).map((text) => `  ${text}`),
        );

        drawn.push(markdown.push(`${line.slice(middle)}\n`));
        expect(markdown.pending).toBe('');

        const rows = drawn.join('').split('\n').slice(1, -1);

        expect(plain(rows)).toEqual(lines.slice(0, index + 1).map((text) => `  ${text}`));
        expect(rows.at(-1)).toContain('\u001b[1mconst');
      }

      drawn.push(markdown.push('```\n'));
      expect(drawn.join('').split('\n')).toHaveLength(count + 2);
    },
  );

  it('loses and doubles no line when a tool call interrupts a block, mid-line or between lines', () => {
    const markdown = stream();
    const out = [markdown.push('```ts\na\nb\nc')];

    out.push(markdown.pause());
    out.push('\n[tool]\n');
    out.push(markdown.push('d\ne\n'));
    out.push(markdown.pause());
    out.push(markdown.pause());
    out.push('[tool]\n');
    out.push(markdown.push('f\n```\n'));
    out.push(markdown.flush());

    const text = out.join('');
    const rule = '── ts ──────────────────────────\n';

    expect(text).toBe(`${rule}  a\n  b\n  c\n[tool]\n${rule}  d\n  e\n[tool]\n${rule}  f\n`);
  });
});
