import { describe, expect, it } from 'vitest';
import { createJsonScanner } from '../json-scan.utils.js';

const scanner = createJsonScanner();
const scanText = (text: string) => {
  const bytes = new TextEncoder().encode(text);

  return scanner.scan({ bytes, start: 0, end: bytes.length });
};
const parses = (text: string): boolean => {
  try {
    JSON.parse(text);

    return true;
  } catch (caughtError) {
    // JSON.parse refuses a document with a SyntaxError; anything else is a bug.
    if (caughtError instanceof SyntaxError) return false;

    throw caughtError;
  }
};

const VALID = [
  '0',
  '-0',
  '-0.0e0',
  '1e999',
  '-1E+2',
  '0.5',
  '1.5e-3',
  '123456789012345678901234567890',
  '""',
  '"\\ud800"',
  '"\\udc00\\ud800"',
  '"\\u00e9"',
  '"\\u00E9"',
  '"\\/\\b\\f\\n\\r\\t\\"\\\\"',
  '"é日😀"',
  '"\u2028\u2029"',
  '"\u007F"',
  '[]',
  '{}',
  '[1,2]',
  '[[],[[]],{}]',
  '{"a":1,"a":2}',
  '{"":null}',
  ' \t\r\n[ ] \n',
  '{ "a" : [ 1 , 2 ] , "b" : { } }',
  'true',
  'false',
  'null',
  '{"a":{"b":[null,true,false,"x",1]}}',
];

const INVALID = [
  '',
  ' ',
  '01',
  '-01',
  '00',
  '1.',
  '.5',
  '+1',
  '1e',
  '1e+',
  '1.e5',
  '0e',
  '-',
  '--1',
  '[-]',
  '0x10',
  'NaN',
  'Infinity',
  '-Infinity',
  'undefined',
  'nul',
  'nulll',
  'True',
  'tru',
  'truefalse',
  '[tru]',
  '[1,]',
  '[,1]',
  '[1 2]',
  '[]]',
  '[}',
  '{]',
  '{"a":[}',
  '{"a":1,}',
  '{,}',
  '{"a"}',
  '{"a" 1}',
  '{"a":}',
  '{"a":1 "b":2}',
  '{"a":1,"b"}',
  '{"a":01}',
  '{a:1}',
  "{'a':1}",
  '{"a":1}}',
  '["a" "b"]',
  '[1,2',
  '[1] [2]',
  '1 2',
  '"abc',
  '"\\"',
  '"\\x"',
  '"\\u12"',
  '"\\u12G4"',
  '"\\u"',
  '"\n"',
  '"\t"',
  '"\u0001"',
  '\u00A01',
  '[\u00A01]',
  '\uFEFF1',
  '\u20281',
  '/**/1',
  '1e999x',
];

describe('the JSON scanner against JSON.parse', () => {
  it.each(VALID)('accepts %j, as JSON.parse does', (text) => {
    expect(parses(text)).toBe(true);
    expect(scanText(text)).toBe('valid');
  });

  it.each(INVALID)('refuses %j, as JSON.parse does', (text) => {
    expect(parses(text)).toBe(false);
    expect(scanText(text)).toBe('invalid');
  });

  it('agrees with JSON.parse on thousands of documents mutated from the valid ones', () => {
    // A fixed seed keeps a failure reproducible.
    let seed = 20_251_203;
    const next = (limit: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

      return seed % limit;
    };
    const alphabet = '[]{}",:\\ -+.eE0129tfnrulsa/u\n\t\r';
    const disagreements: string[] = [];

    for (let round = 0; round < 6_000; round += 1) {
      const base = VALID[next(VALID.length)] ?? '';
      const at = next(base.length + 1);
      const char = alphabet[next(alphabet.length)] ?? '';
      const text =
        round % 3 === 0
          ? base.slice(0, at) + base.slice(at + 1)
          : base.slice(0, at) + char + base.slice(round % 3 === 1 ? at : at + 1);

      if ((scanText(text) === 'valid') !== parses(text)) disagreements.push(JSON.stringify(text));
    }

    expect(disagreements).toEqual([]);
  });
});

describe('the JSON scanner limits and counts', () => {
  it('allows nesting at the depth limit and refuses one level more, even when never closed', () => {
    expect(scanText(`${'['.repeat(128)}${']'.repeat(128)}`)).toBe('valid');
    expect(scanText(`${'['.repeat(129)}${']'.repeat(129)}`)).toBe('too_deep');
    expect(scanText('{"a":'.repeat(129))).toBe('too_deep');
    expect(scanText('['.repeat(1_000))).toBe('too_deep');
  });

  it('reads brackets inside strings as text', () => {
    expect(scanText(`["${'['.repeat(500)}", "\\"${'{'.repeat(500)}"]`)).toBe('valid');
  });

  it('counts the entries of the top level as written, empty and nested ones included', () => {
    const entriesOf = (text: string) => {
      scanText(text);

      return scanner.entries();
    };

    expect(entriesOf('[]')).toBe(0);
    expect(entriesOf('{}')).toBe(0);
    expect(entriesOf('[1,[2,3],{"a":4,"b":5}]')).toBe(3);
    expect(entriesOf('{"a":[1,2,3],"b":{"c":1,"d":2}}')).toBe(2);
    expect(entriesOf('{"a":1,"a":2}')).toBe(2);
    expect(entriesOf('7')).toBe(0);
  });

  it('reads only up to `end`, so a line of a larger buffer is checked alone', () => {
    const bytes = new TextEncoder().encode('{"a":1}\n[2,\n"x"');
    const line = (start: number, end: number) => scanner.scan({ bytes, start, end });

    expect(line(0, 7)).toBe('valid');
    expect(line(8, 11)).toBe('invalid');
    expect(line(12, 15)).toBe('valid');
    expect(line(0, 3)).toBe('invalid');
  });

  it('starts every document afresh: a failed one leaves nothing behind', () => {
    expect(scanText('[[[')).toBe('invalid');
    expect(scanText('[1]')).toBe('valid');
    expect(scanText('['.repeat(200))).toBe('too_deep');
    expect(scanText('{"a":1}')).toBe('valid');
    expect(scanner.entries()).toBe(1);
  });
});
