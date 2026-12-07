import { describe, expect, it } from 'vitest';
import { languageFor } from '../code-languages.utils.js';
import { highlightLine } from '../highlight-code.utils.js';
import type { HighlightState } from '../markdown.types.js';
import { classedTokens, recordingPaint } from '../testing/code-paint.fake.js';

/** The class and text of every painted piece of TypeScript (or `lang`) code, in order. */
const classed = (code: string, lang = 'ts') => classedTokens({ code, lang });

describe('TypeScript and JavaScript: the languages', () => {
  it.each(['ts', 'typescript', 'tsx', 'jsx', 'js', 'javascript', 'mjs', 'cjs', 'node', 'TS'])(
    'colours a %s fence',
    (tag) => {
      expect(languageFor(tag)?.family).toBe('script');
    },
  );
});

describe('TypeScript', () => {
  const code = [
    '@Component({ selector: "x" })',
    'export class Store<T extends Base> implements Repo<T> {',
    '  readonly items: Map<string, Item[]> = new Map();',
    '  async load(id: number): Promise<Item | undefined> {',
    '    const half = total / 2 / 3;',
    '    return id satisfies number as unknown;',
    '  }',
    '}',
    'type Pair<K> = { key: K; value?: string };',
    'interface Shape extends Base {}',
  ].join('\n');

  it('reads keywords, decorators and the type roles', () => {
    const calls = classed(code);

    expect(calls).toContainEqual(['decorator', '@Component']);

    for (const word of ['export', 'class', 'extends', 'implements', 'readonly', 'new', 'async']) {
      expect(calls).toContainEqual(['keyword', word]);
    }

    for (const word of ['const', 'return', 'satisfies', 'as', 'type', 'interface']) {
      expect(calls).toContainEqual(['keyword', word]);
    }

    // After `as` a built-in type name is a type, not a keyword.
    expect(calls).toContainEqual(['type', 'unknown']);

    for (const name of ['Store', 'Base', 'Repo', 'Map', 'Item', 'Promise', 'Pair', 'Shape']) {
      expect(calls).toContainEqual(['type', name]);
    }

    // Built-in types after `:`, `<`, `|`.
    expect(calls.filter(([, text]) => text === 'string')).toEqual([
      ['type', 'string'],
      ['type', 'string'],
    ]);
    expect(calls).toContainEqual(['type', 'number']);
  });

  it('takes `/` after a value for a division and not for a regular expression', () => {
    expect(classed('const half = total / 2 / 3;').some(([style]) => style === 'regex')).toBe(false);
    expect(classed('x = (a + b) / 2 / c').some(([style]) => style === 'regex')).toBe(false);
    expect(classed('x = a[1] / b / c').some(([style]) => style === 'regex')).toBe(false);
  });

  it('does not take a property or a key named like a keyword or a type for one', () => {
    expect(classed('a.default = b.class; c.Foo()')).toEqual([]);
    expect(classed('const o = { type: 1, of: 2, from: 3 };')).toContainEqual(['keyword', 'const']);
    expect(
      classed('const o = { type: 1, of: 2, from: 3 };').filter(([style]) => style === 'keyword'),
    ).toHaveLength(1);
  });

  it('does not take a constant for a type', () => {
    expect(classed('const MAX_DELAY = 5; foo(HTTP, Server);')).toEqual([
      ['keyword', 'const'],
      ['number', '5'],
      ['type', 'Server'],
    ]);
  });
});

describe('JavaScript', () => {
  it('does not read TypeScript-only words or type names after `:`', () => {
    const calls = classed('const o = { a: string, b: number }; readonly = 1', 'js');

    expect(calls).toEqual([
      ['keyword', 'const'],
      ['number', '1'],
    ]);
  });

  it('reads a class and what it extends as types', () => {
    expect(classed('class A extends Base {}', 'js')).toEqual([
      ['keyword', 'class'],
      ['type', 'A'],
      ['keyword', 'extends'],
      ['type', 'Base'],
    ]);
  });
});

describe('numbers', () => {
  it.each(['0xFF_ff', '0b1010', '0o17', '10n', '1_000_000', '1_000.5e-3', '.5', '2e10', '0.1'])(
    'reads %s as one number',
    (literal) => {
      expect(classed(`x = ${literal};`)).toEqual([['number', literal]]);
    },
  );

  it('does not read digits inside a name as a number', () => {
    expect(classed('const a1 = b2 + _3;')).toEqual([['keyword', 'const']]);
  });
});

describe('strings, templates and regular expressions', () => {
  it('reads an escaped quote inside a string as part of it', () => {
    expect(classed(`x = 'it\\'s' + "say \\"hi\\"";`)).toEqual([
      ['string', "'it\\'s'"],
      ['string', '"say \\"hi\\""'],
    ]);
  });

  it('reads nested templates, with code inside each ${}', () => {
    const calls = classed('x = `a ${list.map((y) => `<${y}>`).join(",")} b ${1 + 2}!`;');

    expect(calls).toEqual([
      ['string', '`a '],
      ['string', '`<'],
      ['string', '>`'],
      ['string', '","'],
      ['string', ' b '],
      ['number', '1'],
      ['number', '2'],
      ['string', '!`'],
    ]);
  });

  it('keeps a template going over several lines, with an expression that spans lines', () => {
    const calls = classed('x = `one\n${a +\n b} two\n` + 1');

    expect(calls).toEqual([
      ['string', '`one'],
      ['string', ' two'],
      ['string', '`'],
      ['number', '1'],
    ]);
  });

  it('counts braces inside an interpolation, so an object in it does not end it early', () => {
    expect(classed('x = `a ${ {k: 1}.k } b`;')).toEqual([
      ['string', '`a '],
      ['number', '1'],
      ['string', ' b`'],
    ]);
  });

  it('reads a regular expression where a value can start, with its flags and classes', () => {
    const calls = classed('const re = /^a[/]b+$/gi; s.replace(/\\d+/g, "x"); if (ok) /x/.test(s)');

    expect(calls).toContainEqual(['regex', '/^a[/]b+$/gi']);
    expect(calls).toContainEqual(['regex', '/\\d+/g']);
    expect(classed('return /a/.test(b)')).toContainEqual(['regex', '/a/']);
  });

  it('reads comments: line, block, and JSDoc over several lines', () => {
    expect(classed('a(); // note\n/** doc\n * @param x\n */ b();\n/* c */ d();')).toEqual([
      ['comment', '// note'],
      ['comment', '/** doc'],
      ['comment', ' * @param x'],
      ['comment', ' */'],
      ['comment', '/* c */'],
    ]);
  });

  it('reads optional chaining and nullish operators as plain code', () => {
    expect(classed('a?.b ?? c?.[0] ?? d?.5:1;')).toEqual([
      ['number', '0'],
      ['number', '.5'],
      ['number', '1'],
    ]);
  });
});

describe('JSX and TSX', () => {
  it('reads tags, attributes, string and expression values, and the text between as plain', () => {
    const calls = classed(
      'const el = <Button kind="primary" onClick={() => go(1)} disabled>Don\'t "stop" 5</Button>;',
      'tsx',
    );

    expect(calls).toContainEqual(['tag', 'Button']);
    expect(calls).toContainEqual(['attribute', 'kind']);
    expect(calls).toContainEqual(['string', '"primary"']);
    expect(calls).toContainEqual(['attribute', 'onClick']);
    expect(calls).toContainEqual(['attribute', 'disabled']);
    expect(calls).toContainEqual(['number', '1']);
    // The text between the tags is not code: no string for its quotes, no number for its digit.
    expect(calls).not.toContainEqual(['number', '5']);
    expect(calls.filter(([style]) => style === 'string')).toEqual([['string', '"primary"']]);
    expect(calls.filter(([style]) => style === 'tag')).toEqual([
      ['tag', 'Button'],
      ['tag', 'Button'],
    ]);
  });

  it('reads a tag whose attributes are on several lines, nested elements and fragments', () => {
    const calls = classed(
      [
        'return (',
        '  <>',
        '    <ul',
        '      className="a"',
        '      {...rest}',
        '    >',
        '      <li key={1}>one</li>',
        '    </ul>',
        '  </>',
        ');',
      ].join('\n'),
      'jsx',
    );

    expect(calls.filter(([style]) => style === 'tag').map(([, text]) => text)).toEqual([
      'ul',
      'li',
      'li',
      'ul',
    ]);
    expect(calls).toContainEqual(['attribute', 'className']);
    expect(calls).toContainEqual(['attribute', 'key']);
    expect(calls).toContainEqual(['keyword', 'return']);
  });

  it('does not take a comparison for a tag', () => {
    expect(classed('if (a < b && c <d) {}', 'jsx')).toEqual([['keyword', 'if']]);
    expect(classed('for (let i = 0; i<n; i++) {}', 'js').filter(([s]) => s === 'tag')).toEqual([]);
  });

  it('does not read JSX in plain TypeScript, where `<T>` is a type argument', () => {
    expect(classed('const a = <Foo>b;', 'ts').filter(([style]) => style === 'tag')).toEqual([]);
  });

  it('closes a self-closing tag and goes on with code', () => {
    expect(classed('x = <Input value={3} />; y = 4', 'jsx')).toContainEqual(['number', '4']);
  });
});

describe('state between lines', () => {
  it('returns no state for a finished line and the frames for an unfinished one', () => {
    const language = languageFor('ts');
    const { paint } = recordingPaint();
    const state: HighlightState = undefined;

    if (language === undefined) throw new Error('ts is a language');

    expect(highlightLine({ line: 'a = 1;', language, state, paint }).state).toBeUndefined();
    expect(highlightLine({ line: 'a = `x ${', language, state, paint }).state).toEqual({
      kind: 'script',
      frames: [{ kind: 'template' }, { kind: 'braces', depth: 0 }],
    });
  });
});
