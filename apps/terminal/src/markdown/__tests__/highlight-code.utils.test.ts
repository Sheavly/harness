import { describe, expect, it } from 'vitest';
import { languageFor } from '../code-languages.utils.js';
import { highlightCode, highlightLine } from '../highlight-code.utils.js';
import type { HighlightState } from '../markdown.types.js';
import { recordingPaint } from '../testing/code-paint.fake.js';

/** Tags each painted part with its class, so a test reads what was told apart. */
const { paint } = recordingPaint();

const script = (code: string) => highlightCode({ code, lang: 'ts', paint });

describe('highlightCode', () => {
  it('tells keywords, strings, numbers and comments apart and leaves the rest', () => {
    expect(script('const name = "a\\"b" + 42; // done')).toEqual([
      '<keyword>const</keyword> name = <string>"a\\"b"</string> + <number>42</number>; <comment>// done</comment>',
    ]);
  });

  it('does not take the word inside a longer one for a keyword or a number', () => {
    expect(script('constant x1 = of2')).toEqual(['constant x1 = of2']);
  });

  it('keeps a block comment and a template string painted over several lines', () => {
    expect(script('/* one\n two */ let a = `x\ny` + 1')).toEqual([
      '<comment>/* one</comment>',
      '<comment> two */</comment> <keyword>let</keyword> a = <string>`x</string>',
      '<string>y`</string> + <number>1</number>',
    ]);
  });

  it('ends an unclosed single-line string at the end of its line', () => {
    expect(script('a = "open\nb = 1')).toEqual([
      'a = <string>"open</string>',
      'b = <number>1</number>',
    ]);
  });

  it('does not take `//` in an address, or `#` in a word, for a comment', () => {
    expect(script('fetch("x"); url = http://a')).toEqual([
      'fetch(<string>"x"</string>); url = http:<comment>//a</comment>',
    ]);
    expect(highlightCode({ code: 'echo $#  # note', lang: 'sh', paint })).toEqual([
      'echo $#  <comment># note</comment>',
    ]);
    expect(highlightCode({ code: 'curl http://a # x', lang: 'sh', paint })).toEqual([
      'curl http://a <comment># x</comment>',
    ]);
  });

  it('reads python triple quotes and hash comments', () => {
    expect(highlightCode({ code: 'x = """a\nb"""\n# c', lang: 'python', paint })).toEqual([
      'x = <string>"""a</string>',
      '<string>b"""</string>',
      '<comment># c</comment>',
    ]);
  });

  it('reads strict json: keys, strings, numbers and literals, and no comments', () => {
    expect(highlightCode({ code: '{"a": [1.5e3, null, "b"]}', lang: 'JSON', paint })).toEqual([
      '{<property>"a"</property>: [<number>1.5e3</number>, <keyword>null</keyword>, <string>"b"</string>]}',
    ]);
    expect(highlightCode({ code: '// no\n{"a": 1}', lang: 'json', paint })[0]).toBe('// no');
    expect(highlightCode({ code: '// yes', lang: 'jsonc', paint })[0]).toBe(
      '<comment>// yes</comment>',
    );
  });

  it('leaves code of an unknown or missing language as written', () => {
    expect(highlightCode({ code: 'const a = 1', lang: 'cobol', paint })).toEqual(['const a = 1']);
    expect(highlightCode({ code: 'const a = 1', lang: undefined, paint })).toEqual(['const a = 1']);
  });

  it('does not treat a name from the object prototype as a language', () => {
    expect(languageFor('constructor')).toBeUndefined();
    expect(languageFor('toString')).toBeUndefined();
  });
});

describe('highlightLine', () => {
  it('returns where the next line starts', () => {
    const language = languageFor('ts');
    const state: HighlightState = undefined;

    if (language === undefined) throw new Error('ts is a language');

    expect(highlightLine({ line: 'a /* b', language, state, paint }).state).toEqual({
      kind: 'script',
      frames: [{ kind: 'comment' }],
    });
    expect(highlightLine({ line: 'a // b', language, state, paint }).state).toBeUndefined();
  });
});
