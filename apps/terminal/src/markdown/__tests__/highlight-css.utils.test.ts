import { describe, expect, it } from 'vitest';
import { highlightLine } from '../highlight-code.utils.js';
import { languageFor } from '../code-languages.utils.js';
import { recordingPaint, classedTokens } from '../testing/code-paint.fake.js';
import type { HighlightState } from '../markdown.types.js';

/** The class and text of every painted piece of CSS (or `lang`) code, in order. */
const classed = (code: string, lang = 'css') => classedTokens({ code, lang });

describe('CSS: the languages', () => {
  it.each(['css', 'scss', 'less', 'CSS'])('colours a %s fence', (tag) => {
    expect(languageFor(tag)?.family).toBe('css');
  });
});

describe('CSS', () => {
  it('reads selectors: class, id, element, pseudo class and element, attribute', () => {
    expect(classed('.card > a:hover::before, #main [type="text"], div {')).toEqual([
      ['selector', '.card'],
      ['tag', 'a'],
      // Neighbours of one class are painted as one piece.
      ['selector', ':hover::before'],
      ['selector', '#main'],
      ['attribute', 'type'],
      ['string', '"text"'],
      ['tag', 'div'],
    ]);
  });

  it('reads properties, values, units, colours, custom properties, var(), !important, url()', () => {
    const calls = classed(
      [
        ':root { --brand: #1a2b3c; --gap: 4px; }',
        'a { color: var(--brand) !important; margin: -1.5em 10px 0; width: calc(100% - 2rem) }',
        'b { background: url("a.png") no-repeat, url(data:x;y.svg); content: "a;b" }',
      ].join('\n'),
    );

    expect(calls).toEqual([
      ['selector', ':root'],
      ['variable', '--brand'],
      ['number', '#1a2b3c'],
      ['variable', '--gap'],
      ['number', '4px'],
      ['tag', 'a'],
      ['property', 'color'],
      ['variable', '--brand'],
      ['keyword', '!important'],
      ['property', 'margin'],
      ['number', '-1.5em'],
      ['number', '10px'],
      ['number', '0'],
      ['property', 'width'],
      ['number', '100%'],
      ['number', '2rem'],
      ['tag', 'b'],
      ['property', 'background'],
      ['string', '"a.png"'],
      ['string', 'data:x;y.svg'],
      ['property', 'content'],
      ['string', '"a;b"'],
    ]);
  });

  it('reads at-rules as keywords and their preludes as values', () => {
    expect(
      classed('@import url(https://x.test/a.css);\n@media (min-width: 600px) {\n.a { top: 0 }\n}'),
    ).toEqual([
      ['keyword', '@import'],
      ['string', 'https://x.test/a.css'],
      ['keyword', '@media'],
      ['number', '600px'],
      ['selector', '.a'],
      ['property', 'top'],
      ['number', '0'],
    ]);
  });

  it('reads a comment over several lines, and a selector list and a value over several lines', () => {
    expect(
      classed('/* a\n b */ h1,\nh2 {\n  grid-template-areas:\n    "a b"\n    "c d";\n}'),
    ).toEqual([
      ['comment', '/* a'],
      ['comment', ' b */'],
      ['tag', 'h1'],
      ['tag', 'h2'],
      ['property', 'grid-template-areas'],
      ['string', '"a b"'],
      ['string', '"c d"'],
    ]);
  });

  it('does not read `//` as a comment in plain CSS', () => {
    expect(classed('a { background: url(//cdn.test/x.png) }').some(([s]) => s === 'comment')).toBe(
      false,
    );
    expect(classed('// not a comment\na { top: 0 }').some(([s]) => s === 'comment')).toBe(false);
  });

  it('reads keyframe selectors with percentages as numbers', () => {
    expect(classed('@keyframes spin { from { top: 0 } 50% { top: 1px } }')).toContainEqual([
      'number',
      '50%',
    ]);
  });
});

describe('SCSS and Less (best effort)', () => {
  it('reads nesting, `&`, `$var` and `//` comments in SCSS', () => {
    const calls = classed(
      '$gap: 4px; // spacing\n.a {\n  &:hover { color: red; }\n  &-x { margin: $gap; }\n}',
      'scss',
    );

    expect(calls).toEqual([
      ['variable', '$gap'],
      ['number', '4px'],
      ['comment', '// spacing'],
      ['selector', '.a'],
      ['selector', '&:hover'],
      ['property', 'color'],
      ['selector', '&-x'],
      ['property', 'margin'],
      ['variable', '$gap'],
    ]);
  });

  it('reads `@var` in Less as a variable and `//` as a comment', () => {
    expect(classed('@color: #fff; // c\n.b { color: @color; }', 'less')).toEqual([
      ['variable', '@color'],
      ['number', '#fff'],
      ['comment', '// c'],
      ['selector', '.b'],
      ['property', 'color'],
      ['variable', '@color'],
    ]);
  });
});

describe('CSS state between lines', () => {
  it('returns no state outside a block and the depth and statement inside one', () => {
    const language = languageFor('css');
    const { paint } = recordingPaint();
    const state: HighlightState = undefined;

    if (language === undefined) throw new Error('css is a language');

    expect(highlightLine({ line: 'a { top: 0 }', language, state, paint }).state).toBeUndefined();
    expect(highlightLine({ line: 'a {', language, state, paint }).state).toEqual({
      kind: 'css',
      depth: 1,
      mode: 'start',
      comment: false,
    });
    expect(highlightLine({ line: '/* open', language, state, paint }).state).toMatchObject({
      comment: true,
    });
  });
});
