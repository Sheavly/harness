import { visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { stepOutputsText } from '../../outputs/step-output-text.utils.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';

const { toolDone } = itemFeed;

const FILE = [
  'const MAX = 3;',
  'export function retry(): void {',
  '  // note',
  '  return;',
  '}',
  '',
  'let a = 1;',
  'let b = 2;',
  'let c = 3;',
  'let d = 4;',
  'let e = 5;',
  'let f = 6;',
];

/** A `read_file` result for lines `first`… of `path`, with the tool's note after the lines. */
function read(params: { path?: string; lines?: string[]; first?: number; note?: string }) {
  const { path = 'src/retry.ts', lines = FILE, first = 10, note = 'NOTE: read on' } = params;

  return toolDone({
    n: 1,
    name: 'read_file',
    description: 'Read',
    result: {
      content: `${lines.join('\n')}\n\n${note}`,
      artifacts: [
        {
          kind: 'file_read',
          path,
          startLine: first,
          endLine: first + lines.length - 1,
          totalLines: 40,
          whole: false,
        },
      ],
    },
  });
}

/** The rows drawn under a step: indented by four, as the step's own lines are not. */
const previewRows = (out: string): string[] =>
  out.split('\n').filter((row) => row.startsWith('    '));

/** Every row fits `columns`, and the output says it cut something with `…`. */
function expectCutTo(params: { out: string; columns: number }): void {
  const rows = previewRows(params.out);

  expect(rows.length).toBeGreaterThan(1);

  for (const row of rows) expect(visibleWidth(row)).toBeLessThanOrEqual(params.columns);

  expect(params.out).toContain('…');
}

/** Nothing a terminal would act on is left in what was written. */
function expectNoRawControls(raw: string): void {
  for (const control of ['\u001b]', '\u0007', '\u202e', '\u009d', '\u001b[2J']) {
    expect(raw).not.toContain(control);
  }
}

function search(matches: { path: string; line: number; text?: string }[]) {
  return toolDone({
    n: 1,
    name: 'grep',
    description: 'Search',
    result: {
      content: 'x',
      artifacts: [
        {
          kind: 'grep_matches',
          pattern: 'x',
          searched: '.',
          truncated: false,
          skipped: '',
          mode: 'content',
          matches,
        },
      ],
    },
  });
}

const setup = (columns = 80) => itemRenderer(createChatLook({ columns: () => columns }));

describe('a file read, drawn under its step', () => {
  it('shows the first four lines with their real numbers, then how many more there are', () => {
    const { hear, out, renderer } = setup();

    hear(read({}));

    expect(out()).toContain(
      [
        '    10  const MAX = 3;',
        '    11  export function retry(): void {',
        '    12    // note',
        '    13    return;',
        '    ▸ 8 more lines · /output 1',
        '',
      ].join('\n'),
    );
    expect(renderer.outputs.outputs[0]).toMatchObject({
      lines: 12,
      source: { lang: 'ts', firstLine: 10 },
    });
    expect(renderer.latestExpandable).toBe('output');
  });

  it('highlights the lines by the extension of the path and not by a guess', () => {
    const typescript = setup();
    const markdown = setup();

    typescript.hear(read({}));
    markdown.hear(read({ path: 'docs/retry.md' }));

    expect(typescript.raw()).toContain('\u001b[1mconst\u001b[22m');
    expect(typescript.raw()).toContain('\u001b[3m');
    expect(markdown.raw()).not.toContain('\u001b[1mconst');
    expect(markdown.out()).toContain('10  const MAX = 3;');
  });

  it('shows a short read whole, with no marker, and keeps nothing to expand', () => {
    const { hear, out, renderer } = setup();

    hear(read({ lines: ['a', 'b'], first: 99 }));

    expect(out()).toContain('     99  a\n    100  b\n');
    expect(out()).not.toContain('▸');
    expect(renderer.outputs.outputs).toHaveLength(0);
  });

  it.each([20, 40, 60, 80])('cuts every row at %i columns with …', (columns) => {
    const { hear, out } = setup(columns);

    hear(read({ lines: ['const x = "' + 'long '.repeat(30) + '";', ...FILE] }));

    // The step's own result line is the step's, and wraps; the preview rows are under it.
    expect(previewRows(out()).length).toBeGreaterThan(4);
    expectCutTo({ out: out(), columns });
  });

  it('escapes the path and every line: a file is not trusted', () => {
    const { hear, out, raw } = setup();

    hear(
      read({
        path: 'src/\u001b]52;c;QUJD\u0007x.ts',
        lines: ['x = "\u001b[2J\u001b]52;c;QUJD\u0007\u202e";', '// \u0007 \u009d', '\u0000'],
      }),
    );

    expectNoRawControls(raw());
    expect(out()).toContain('\\u001b]52;c;QUJD\\u0007\\u202e');
    expect(out()).toContain('\\u0000');
  });

  it('shows the whole kept read with numbers and colour in /output, without the tool’s note', () => {
    const { hear, renderer } = setup();

    hear(read({}));

    const shown = stepOutputsText({ outputs: renderer.outputs.outputs, target: '1' });

    const text = stripVTControlCharacters(shown);

    expect(text).toContain('    10  const MAX = 3;');
    expect(text).toContain('    15  \n');
    expect(text).toContain('    21  let f = 6;');
    expect(shown).toContain('\u001b[1mconst\u001b[22m');
    expect(text).not.toContain('NOTE');
  });

  it('keeps the plain log as it was: no preview, nothing to expand', () => {
    const { hear, out, renderer } = itemRenderer(logLook);

    hear(read({}));

    expect(out()).not.toContain('const MAX');
    expect(out()).not.toContain('▸');
    expect(renderer.outputs.outputs).toHaveLength(0);
  });
});

describe('a search match, drawn under its step', () => {
  const matches = [
    { path: 'src/a.ts', line: 3, text: '    const x = "y"; // z' },
    { path: 'styles/b.css', line: 7, text: '  color: #fff;' },
    { path: 'README.md', line: 1, text: 'const x = 1' },
    { path: 'src/d.ts', line: 9, text: 'let q' },
  ];

  it('shows the matched line after path:line, highlighted by the path’s language', () => {
    const { hear, out, raw } = setup();

    hear(search(matches));

    expect(out()).toContain(
      [
        '    4 matches in 4 files',
        '    src/a.ts:3  const x = "y"; // z',
        '    styles/b.css:7  color: #fff;',
        '    README.md:1  const x = 1',
        '    ▸ 1 more match · /output 1',
      ].join('\n'),
    );
    // The path is dim, the text of a `.ts` match is read as TypeScript, a `.css` one as CSS, `.md` is not read.
    expect(raw()).toContain('\u001b[90msrc/a.ts:3\u001b[39m  \u001b[1mconst\u001b[22m');
    expect(raw()).toContain('\u001b[33m#fff\u001b[39m');
    expect(raw()).not.toContain('\u001b[1mconst\u001b[22m x = 1');
  });

  it.each([20, 40, 60])('cuts every match row at %i columns with …', (columns) => {
    const { hear, out } = setup(columns);

    hear(search([{ path: 'src/a.ts', line: 1, text: `x = "${'long '.repeat(40)}"` }]));

    expectCutTo({ out: out(), columns });
  });

  it('escapes a hostile path and a hostile matched line', () => {
    const { hear, out, raw } = setup(200);

    hear(
      search([
        {
          path: 'src/\u001b]52;c;QUJD\u0007.ts',
          line: 1,
          text: 'x = "\u001b[2J\u001b]52;c;QUJD\u0007\u202e"\nfake row',
        },
      ]),
    );

    expectNoRawControls(raw());
    expect(out()).toContain('\\u001b]52;c;QUJD\\u0007');
    // One match is one row, whatever its text holds.
    expect(
      out()
        .split('\n')
        .filter((row) => row.includes('fake row')),
    ).toHaveLength(1);
    expect(out()).toContain('\\u202e" fake row');
  });

  it('shows only paths and line numbers when the search carries no text', () => {
    const { hear, out } = setup();

    hear(search([{ path: 'src/a.ts', line: 3 }]));

    expect(out()).toContain('    src/a.ts:3\n');
  });

  it('does not highlight what a shell command printed, even when it looks like code', () => {
    const { hear, raw } = setup();

    hear(
      toolDone({
        n: 1,
        callId: 'c1',
        description: 'Run',
        result: { content: 'const x = "y"; // z\nsrc/a.ts:3:let q = 1' },
      }),
    );

    expect(raw()).not.toContain('\u001b[1mconst');
    expect(raw()).not.toContain('\u001b[32m"y"');
  });
});
