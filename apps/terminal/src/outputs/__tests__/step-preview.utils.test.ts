import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { PREVIEW_MATCHES, PREVIEW_TAIL_LINES, SEARCH_ROW_MAX } from '../outputs.constants.js';
import { collapsedStepOutput } from '../step-output-text.utils.js';
import { outputLines, stepPreview } from '../step-preview.utils.js';

const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n');

const command = (content: string) => stepPreview({ content, artifacts: [], runsCommand: true });

describe('outputLines', () => {
  it('drops escape codes, widens tabs and trims the end of each line', () => {
    expect(outputLines('\u001b[32mok\u001b[0m  \n\tdone   ')).toEqual(['ok', '  done']);
  });

  it('collapses runs of blank lines and cuts blank lines at both ends', () => {
    expect(outputLines('\n\na\n\n\n\nb\n\n')).toEqual(['a', '', 'b']);
  });

  it('keeps only the last state of a line a progress bar redraws with a carriage return', () => {
    expect(outputLines('10%\r50%\r100%\ndone\r\n')).toEqual(['100%', 'done']);
  });

  it('shows every other control character, bidi overrides included, as a visible code', () => {
    const [line = ''] = outputLines('a\u0007b\u202ec\u0085d');

    expect(line).toBe('a\\u0007b\\u202ec\\u0085d');
  });

  it('never throws on odd input and has nothing for an empty output', () => {
    expect(outputLines('')).toEqual([]);
    expect(outputLines('\u001b]52;c;QUJD\u0007')).toEqual([]);
    expect(outputLines('\ud800 lone surrogate')).toHaveLength(1);
  });
});

describe('stepPreview: a command', () => {
  it('shows all of a short output, with nothing hidden', () => {
    expect(command('a\nb')).toEqual({
      kind: 'tail',
      heading: undefined,
      rows: ['a', 'b'],
      hidden: 0,
    });
  });

  it('shows the last lines of a long one and counts the earlier ones', () => {
    const preview = command(numbered(60));

    expect(preview?.rows).toHaveLength(PREVIEW_TAIL_LINES);
    expect(preview?.rows.at(-1)).toBe('line 60');
    expect(preview?.hidden).toBe(60 - PREVIEW_TAIL_LINES);
  });

  it('counts a line after collapsing blank runs, so what is hidden is what a person would count', () => {
    expect(command(`a\n\n\n\n${numbered(4)}`)?.hidden).toBe(2);
  });

  it('has nothing for a command that printed nothing, or only blanks', () => {
    expect(command('')).toBeUndefined();
    expect(command('\n \n')).toBeUndefined();
  });

  it('has nothing for a tool that does not run a command', () => {
    expect(stepPreview({ content: 'text', artifacts: [], runsCommand: false })).toBeUndefined();
  });
});

describe('stepPreview: a search', () => {
  const result = (rest: object) => ({
    kind: 'grep_matches',
    pattern: 'x',
    searched: '.',
    truncated: false,
    skipped: '',
    ...rest,
  });
  const search = (artifact: object) =>
    stepPreview({
      content: 'ignored: the artifact is read',
      // The artifact is a union of shapes the test builds field by field.
      artifacts: [artifact as never],
      runsCommand: false,
    });
  const match = (path: string, line: number) => ({ path, line, text: 'text' });

  it('says how many matches in how many files and shows the first ones as path:line', () => {
    const matches = Array.from({ length: 5 }, (_, index) =>
      match(index < 3 ? 'a.ts' : 'b.ts', index + 1),
    );

    expect(search(result({ mode: 'content', matches }))).toEqual({
      kind: 'matches',
      heading: '5 matches in 2 files',
      rows: ['a.ts:1', 'a.ts:2', 'a.ts:3'].slice(0, PREVIEW_MATCHES),
      hidden: 2,
      // The matched text, with the language of its path.
      matchCode: [
        { text: 'text', lang: 'ts' },
        { text: 'text', lang: 'ts' },
        { text: 'text', lang: 'ts' },
      ],
    });
  });

  it('says one match and one file in the singular, and no matches in words', () => {
    expect(search(result({ mode: 'content', matches: [match('a.ts', 4)] }))?.heading).toBe(
      '1 match in 1 file',
    );
    expect(search(result({ mode: 'content', matches: [] }))).toEqual({
      kind: 'matches',
      heading: 'no matches',
      rows: [],
      hidden: 0,
      matchCode: [],
    });
  });

  it('marks a count as at least when the tool cut its results', () => {
    const matches = [match('a.ts', 1), match('a.ts', 2)];

    expect(search(result({ mode: 'content', matches, truncated: true }))?.heading).toBe(
      '2+ matches in 1 file',
    );
  });

  it('shows the paths of a search for files, and a path with its count for a search for counts', () => {
    expect(search(result({ mode: 'files', files: ['a.ts', 'b.ts'] }))).toMatchObject({
      heading: '2 files',
      rows: ['a.ts', 'b.ts'],
    });
    expect(
      search(
        result({
          mode: 'count',
          counts: [
            { path: 'a.ts', count: 3 },
            { path: 'b.ts', count: 1 },
          ],
        }),
      ),
    ).toMatchObject({ heading: '4 matches in 2 files', rows: ['a.ts (3)', 'b.ts (1)'] });
  });

  it('escapes a path with controls in it: a file name is not trusted', () => {
    const preview = search(result({ mode: 'files', files: ['a\u001b]52;c;QUJD\u0007b'] }));

    expect(preview?.rows.join('')).not.toContain('\u001b');
    expect(preview?.rows.join('')).not.toContain('\u0007');
    expect(preview?.rows.join('')).toContain('\\u001b');
  });

  it.each([
    ['content', { matches: [match('a\nFORGED  ⎿ ok\n', 1)] }],
    ['files', { files: ['a\nFORGED  ⎿ ok\n'] }],
    ['count', { counts: [{ path: 'a\nFORGED  ⎿ ok\n', count: 2 }] }],
  ])('draws a path with a line break in a %s search as one indented, dim row', (mode, rest) => {
    const preview = search(result({ mode, ...rest }));

    expect(preview?.rows).toHaveLength(1);
    expect(preview?.rows[0]).not.toMatch(/[\n\r\t]/);

    const drawn = collapsedStepOutput({
      preview: { kind: 'matches', heading: 'h', rows: [], hidden: 0, ...preview, number: 1 },
      columns: 80,
    });
    const rows = drawn.split('\n').filter((row) => row !== '');

    // The heading and the one match row: nothing starts at column 0, and the forged text is inside the dim row.
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.startsWith('    ')).toBe(true);
    expect(stripVTControlCharacters(rows[1] ?? '')).toContain('a FORGED ⎿ ok');
    expect(drawn).not.toBe(stripVTControlCharacters(drawn));
  });

  it('shows a tab, a carriage return and other controls in a path on the one line', () => {
    const preview = search(result({ mode: 'files', files: ['a\tb\rc\u0000d'] }));

    expect(preview?.rows).toEqual(['a b c\\u0000d']);
  });

  it('bounds a huge path', () => {
    const preview = search(result({ mode: 'files', files: ['x'.repeat(1_000_000)] }));

    expect(preview?.rows[0]?.length).toBeLessThanOrEqual(SEARCH_ROW_MAX + 1);
  });

  it.each([
    ['no matches', { mode: 'content' }],
    ['matches that is not an array', { mode: 'content', matches: 'nope' }],
    ['matches of null', { mode: 'content', matches: [null] }],
    ['a path that is not a string', { mode: 'content', matches: [{ path: 7, line: 1 }] }],
    ['files that is an object', { mode: 'files', files: {} }],
    ['a file that is not a string', { mode: 'files', files: [1] }],
    ['no counts', { mode: 'count' }],
    ['a count that is not finite', { mode: 'count', counts: [{ path: 'a', count: Infinity }] }],
    ['an unknown mode', { mode: 'other' }],
    ['a truncated that is not a boolean', { mode: 'files', files: [], truncated: 'yes' }],
  ])('gives no preview, and does not throw, for a search with %s', (_name, rest) => {
    expect(() => search(result(rest))).not.toThrow();
    expect(search(result(rest))).toBeUndefined();
  });

  it('shows a huge count as it is, without throwing', () => {
    const counts = [{ path: 'a.ts', count: 1e21 }];

    expect(search(result({ mode: 'count', counts }))?.rows).toEqual(['a.ts (1e+21)']);
  });
});
