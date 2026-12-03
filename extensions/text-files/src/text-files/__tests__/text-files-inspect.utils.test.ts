import { describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { attachmentFactsSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { textFilesType } from '../text-files-type.utils.js';

const type = textFilesType();
const inspect = (text: string, mediaType: string) =>
  type.inspect({ bytes: new TextEncoder().encode(text), mediaType });

describe('the media types the type takes', () => {
  it('are exactly the declared text and data types, each once, and none that is scriptable', () => {
    expect([...type.mediaTypes].sort()).toEqual([
      'application/json',
      'application/x-ndjson',
      'text/csv',
      'text/markdown',
      'text/plain',
      'text/tab-separated-values',
    ]);
    expect(new Set(type.mediaTypes).size).toBe(type.mediaTypes.length);
    expect(type.mediaTypes).not.toContain('text/html');
    expect(type.mediaTypes).not.toContain('image/svg+xml');
    expect(type.mediaTypes).not.toContain('application/xml');
    expect(type.mediaTypes).not.toContain('text/xml');
  });
});

describe('inspect of prose', () => {
  it('keeps the encoding, the characters and the lines of plain text and Markdown', () => {
    expect(inspect('# Title\n\nbody\n', 'text/markdown')).toEqual({
      encoding: 'utf-8',
      characters: 14,
      lines: 3,
    });
    expect(inspect('a\r\nb', 'text/plain')).toMatchObject({ lines: 2 });
  });

  it('says a byte order mark was there', () => {
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, 0x68, 0x69]);

    expect(type.inspect({ bytes, mediaType: 'text/plain' })).toMatchObject({
      encoding: 'utf-8-bom',
      characters: 2,
    });
  });

  it('accepts a huge single line and 32 MiB of one letter within a loose time bound', () => {
    const started = performance.now();
    const facts = type.inspect({
      bytes: new Uint8Array(32 * 1024 * 1024).fill(0x61),
      mediaType: 'text/plain',
    });

    expect(facts).toMatchObject({ lines: 1, characters: 32 * 1024 * 1024 });
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('refuses bytes that are not text, with an invalid_attachment error', () => {
    for (const bytes of [[0x00, 0x01], [0xff, 0xfe, 0x61, 0x00], [0xc3]]) {
      expect(() =>
        type.inspect({ bytes: Uint8Array.from(bytes), mediaType: 'text/plain' }),
      ).toThrow(expect.objectContaining({ reason: 'invalid_attachment' }));
    }
  });
});

describe('inspect of JSON', () => {
  it('keeps what the document is and how many entries its top level has', () => {
    expect(inspect('{"a":1,"b":[1,2]}', 'application/json')).toMatchObject({
      json: 'object',
      entries: 2,
    });
    expect(inspect('[1,2,3]', 'application/json')).toMatchObject({ json: 'array', entries: 3 });
    expect(inspect('"x"', 'application/json')).toMatchObject({ json: 'string' });
    expect(inspect('null', 'application/json')).toMatchObject({ json: 'null' });
  });

  it('accepts numbers JSON.parse cannot hold exactly (1e999, a big integer) because it keeps the text', () => {
    expect(
      inspect('{"n":1e999,"big":123456789012345678901234567890}', 'application/json'),
    ).toMatchObject({
      json: 'object',
    });
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['a trailing comma', '[1,2,]'],
    ['an empty document', '   '],
  ])('refuses %s without repeating its content', (_label, text) => {
    const attempt = () => inspect(text, 'application/json');

    expect(attempt).toThrow(AttachmentError);
    expect(attempt).toThrow(/not valid JSON/);
  });

  it('refuses a depth bomb before parsing it, however long', () => {
    const bomb = '['.repeat(1_000_000);
    const started = performance.now();

    expect(() => inspect(bomb, 'application/json')).toThrow(/nests deeper than 128/);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('allows nesting at the limit and ignores brackets inside strings', () => {
    const atLimit = `${'['.repeat(128)}${']'.repeat(128)}`;
    const inStrings = `["${'['.repeat(500)}", "\\"${'{'.repeat(500)}"]`;

    expect(inspect(atLimit, 'application/json')).toMatchObject({ json: 'array' });
    expect(inspect(inStrings, 'application/json')).toMatchObject({ entries: 2 });
    expect(() => inspect('['.repeat(129) + ']'.repeat(129), 'application/json')).toThrow(/deeper/);
  });
});

describe('inspect of NDJSON', () => {
  it('counts the records and skips blank lines', () => {
    expect(inspect('{"a":1}\n\n{"a":2}\r\n[3]\n', 'application/x-ndjson')).toMatchObject({
      records: 3,
    });
  });

  it('names the first bad line and not its content', () => {
    const attempt = () => inspect('{"a":1}\n{"a":\n{"a":3}', 'application/x-ndjson');

    expect(attempt).toThrow(/Line 2 is not valid JSON/);
    expect(attempt).not.toThrow(/"a":3/);
  });

  it('refuses a file with no record, a line past the cap and a deep line', () => {
    expect(() => inspect('\n \n', 'application/x-ndjson')).toThrow(/no JSON records/);
    expect(() => inspect(`"${'a'.repeat(4_194_304)}"`, 'application/x-ndjson')).toThrow(
      /Line 1 is longer/,
    );
    expect(() => inspect('['.repeat(200), 'application/x-ndjson')).toThrow(/Line 1 nests deeper/);
  });

  it('checks many short lines without building an array of them', () => {
    const lines = '1\n'.repeat(200_000);

    expect(inspect(lines, 'application/x-ndjson')).toMatchObject({ records: 200_000 });
  });
});

describe('inspect of CSV and TSV', () => {
  it('detects the delimiter and counts the records and the header columns', () => {
    expect(inspect('a,b,c\n1,2,3\n4,5,6\n', 'text/csv')).toMatchObject({
      delimiter: 'comma',
      records: 3,
      columns: 3,
    });
    expect(inspect('a;b\n1;2', 'text/csv')).toMatchObject({ delimiter: 'semicolon', columns: 2 });
    expect(inspect('a|b|c\n1|2|3', 'text/csv')).toMatchObject({ delimiter: 'pipe', columns: 3 });
    expect(inspect('a\tb\n1\t2', 'text/tab-separated-values')).toMatchObject({
      delimiter: 'tab',
      columns: 2,
    });
  });

  it('keeps a newline, a delimiter and a doubled quote inside quotes as one field', () => {
    const text = 'name,note\n"Ada","line one\nline two, still ""one"" field"\n"Bob",x\r\n';

    expect(inspect(text, 'text/csv')).toMatchObject({ records: 3, columns: 2 });
  });

  it('reads CRLF, lone CR and a missing last newline as record ends and skips blank lines', () => {
    expect(inspect('a,b\r\n1,2\r\n\r\n3,4', 'text/csv')).toMatchObject({ records: 3 });
    expect(inspect('a,b\r1,2\r3,4', 'text/csv')).toMatchObject({ records: 3 });
  });

  it('accepts ragged rows and a quote in the middle of an unquoted field', () => {
    expect(inspect('a,b,c\n1,2\n5\'6,say "hi",x,y', 'text/csv')).toMatchObject({ records: 3 });
  });

  it.each([
    ['an unclosed quote', 'a,b\n"open,1\n2,3\n'],
    ['an unclosed quote at the very end', 'a,"b'],
  ])('refuses %s as unbalanced', (_label, text) => {
    expect(() => inspect(text, 'text/csv')).toThrow(/quotes are unbalanced/);
  });

  it('refuses a file with no record', () => {
    expect(() => inspect('\n\n', 'text/csv')).toThrow(/no records/);
  });
});

describe('the facts', () => {
  it.each([
    ['text/plain', 'a\nb'],
    ['text/markdown', '# x'],
    ['text/csv', 'a,b\n1,2'],
    ['text/tab-separated-values', 'a\tb'],
    ['application/json', '{"a":[1]}'],
    ['application/x-ndjson', '{"a":1}\n{"a":2}'],
  ])('of %s are few, short, and a valid facts record', (mediaType, text) => {
    const facts = inspect(text, mediaType);

    expect(attachmentFactsSchema.safeParse(facts).success).toBe(true);
    expect(Object.keys(facts).length).toBeLessThanOrEqual(8);
  });
});
