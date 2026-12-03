import { describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { attachmentFactsSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { cpuMilliseconds } from '../../testing/cpu-time.fake.js';
import { textFilesType } from '../text-files-type.utils.js';

/**
 * The largest file the harness takes, and the most CPU it may cost. Under Vitest the slowest shape
 * measured about 1.5 s (the built code takes half that: Vitest reads every import through a
 * getter); the bound is about three times that, and the old code took 4 to 8 s on the same shapes.
 */
const HOSTILE_FILE_BYTES = 32 * 1024 * 1024;
const HOSTILE_FILE_CPU_MS = 4_500;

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

  it('counts the characters as UTF-16 code units, as a JavaScript string would', () => {
    expect(inspect('a😀é日', 'text/plain')).toMatchObject({ characters: 5 });
    expect(inspect('a\u{10FFFF}', 'text/plain')).toMatchObject({ characters: 3 });
  });

  it('refuses DEL and keeps noncharacters', () => {
    expect(() => inspect('a\u007Fb', 'text/plain')).toThrow(/control characters/);
    expect(inspect('a\uFFFEb\uFFFF', 'text/plain')).toMatchObject({ characters: 4 });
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

  it('refuses a depth bomb at once, however long', () => {
    const bomb = '['.repeat(1_000_000);

    expect(() => inspect(bomb, 'application/json')).toThrow(/nests deeper than 128/);
  });

  it('reads JSON as the standard says: no leading zero, a lone surrogate escape is fine, duplicate keys count', () => {
    expect(() => inspect('[01]', 'application/json')).toThrow(/not valid JSON/);
    expect(() => inspect('{"a":NaN}', 'application/json')).toThrow(/not valid JSON/);
    expect(() => inspect('\u00A0[]', 'application/json')).toThrow(/not valid JSON/);
    expect(inspect('["\\ud800", -0, 1e999]', 'application/json')).toMatchObject({ entries: 3 });
    expect(inspect('{"a":1,"a":2}', 'application/json')).toMatchObject({ entries: 2 });
    expect(inspect('[]', 'application/json')).toMatchObject({ json: 'array', entries: 0 });
    expect(inspect('{}', 'application/json')).toMatchObject({ json: 'object', entries: 0 });
    expect(inspect('true', 'application/json')).toMatchObject({ json: 'boolean' });
    expect(inspect('-0', 'application/json')).toMatchObject({ json: 'number' });
  });

  it('reads a document after a byte order mark', () => {
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('[1]')]);

    expect(type.inspect({ bytes, mediaType: 'application/json' })).toMatchObject({
      encoding: 'utf-8-bom',
      characters: 3,
      entries: 1,
    });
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

  it('treats only the whitespace JSON allows as blank: a line of U+00A0 or U+FEFF is invalid, not skipped', () => {
    expect(inspect(' \t\r\n{"a":1}\n \t \n', 'application/x-ndjson')).toMatchObject({ records: 1 });
    expect(() => inspect('{"a":1}\n\u00A0\n{"a":2}', 'application/x-ndjson')).toThrow(
      /Line 2 is not valid JSON/,
    );
    expect(() => inspect('{"a":1}\n\uFEFF\n', 'application/x-ndjson')).toThrow(/Line 2 is not/);
    expect(() => inspect('{"a":1}\n\u2003 \n', 'application/x-ndjson')).toThrow(/Line 2 is not/);
  });

  it('counts lines and records of a file whose last line has no ending, and names a bad last line', () => {
    expect(inspect('1\n2\n3', 'application/x-ndjson')).toMatchObject({ records: 3, lines: 3 });
    expect(() => inspect('1\n2\n[3', 'application/x-ndjson')).toThrow(/Line 3 is not valid/);
  });

  it('refuses more than a million records', () => {
    expect(() => inspect('1\n'.repeat(1_000_001), 'application/x-ndjson')).toThrow(
      /more than 1000000 records/,
    );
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

  it('reads a header-only file as one record, with or without a line ending', () => {
    expect(inspect('a,b,c', 'text/csv')).toMatchObject({ records: 1, columns: 3 });
    expect(inspect('a,b,c\n', 'text/csv')).toMatchObject({ records: 1, columns: 3 });
    expect(inspect('\n\na;b\n', 'text/csv')).toMatchObject({ delimiter: 'semicolon', columns: 2 });
  });

  it('takes the delimiter from the first record only, even when later records say otherwise', () => {
    // Every later line has many semicolons, but the header has two commas.
    const text = `a,b,c\n${'1;2;3;4;5;6;7;8\n'.repeat(1_000)}`;

    expect(inspect(text, 'text/csv')).toMatchObject({ delimiter: 'comma', columns: 3 });
  });

  it('takes the delimiter from the first record, which may be quoted and hold other delimiters', () => {
    expect(inspect('"a;b;c",d\n1,2', 'text/csv')).toMatchObject({ delimiter: 'comma', columns: 2 });
    expect(inspect('a|b\n1|2', 'text/csv')).toMatchObject({ delimiter: 'pipe', columns: 2 });
  });

  it('counts the columns of the first record, and ragged later rows change nothing', () => {
    expect(inspect('a,b\n1,2,3,4\n5\n', 'text/csv')).toMatchObject({ records: 3, columns: 2 });
  });

  it('reads a CSV after a byte order mark, so a quoted first field still opens its quote', () => {
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('"a,b",c\n1,2')]);

    expect(type.inspect({ bytes, mediaType: 'text/csv' })).toMatchObject({
      delimiter: 'comma',
      columns: 2,
      records: 2,
    });
  });
});

describe('a file as big as the harness takes, made to be slow', () => {
  const big = (fill: number) => new Uint8Array(HOSTILE_FILE_BYTES).fill(fill);
  const wrap = (unit: string) => {
    const body = `${`${unit},`.repeat(Math.floor((HOSTILE_FILE_BYTES - 8) / (unit.length + 1)))}0`;

    return new TextEncoder().encode(`[${body}]`);
  };
  /** The facts of a file that is accepted, with the CPU time and the heap `inspect` took. */
  const measured = (bytes: Uint8Array, mediaType: string) => {
    const heapBefore = process.memoryUsage().heapUsed;
    let facts: unknown;
    const cpu = cpuMilliseconds(() => {
      facts = type.inspect({ bytes, mediaType });
    });

    return { facts, cpu, heap: process.memoryUsage().heapUsed - heapBefore };
  };
  const cpuOf = (bytes: Uint8Array, mediaType: string) =>
    cpuMilliseconds(() => {
      try {
        type.inspect({ bytes, mediaType });
      } catch (caughtError) {
        // A refusal is a result too: what is measured is how long the answer took.
        if (!(caughtError instanceof AttachmentError)) throw caughtError;
      }
    });

  it.each([
    ['text/csv', 0x0a],
    ['application/x-ndjson', 0x0a],
    ['text/plain', 0x0a],
    ['text/csv', 0x2c],
    ['text/csv', 0x22],
    ['application/json', 0x31],
    ['application/json', 0x5b],
  ])('costs %s of byte %i little CPU', (mediaType, byte) => {
    expect(cpuOf(big(byte), mediaType)).toBeLessThan(HOSTILE_FILE_CPU_MS);
  });

  it('costs 32 MiB of one letter little CPU and counts them all', () => {
    const { facts, cpu } = measured(big(0x61), 'text/plain');

    expect(facts).toMatchObject({ lines: 1, characters: HOSTILE_FILE_BYTES });
    expect(cpu).toBeLessThan(HOSTILE_FILE_CPU_MS);
  });

  it('refuses a million lines past the cap without a slow walk', () => {
    const bytes = new TextEncoder().encode('1\n'.repeat(16_000_000));

    expect(() => type.inspect({ bytes, mediaType: 'application/x-ndjson' })).toThrow(/more than/);
    expect(cpuOf(bytes, 'application/x-ndjson')).toBeLessThan(HOSTILE_FILE_CPU_MS);
  });

  it('checks a million tiny NDJSON lines quickly', () => {
    const bytes = new TextEncoder().encode('{}\n'.repeat(1_000_000));
    const { facts, cpu } = measured(bytes, 'application/x-ndjson');

    expect(facts).toMatchObject({ records: 1_000_000, lines: 1_000_000 });
    expect(cpu).toBeLessThan(HOSTILE_FILE_CPU_MS);
  });

  it.each([
    ['empty arrays', '[]'],
    ['empty objects', '{}'],
    ['zeros', '0'],
  ])('checks 32 MiB of wide JSON (%s) in little CPU and almost no heap', (_label, unit) => {
    const { facts, cpu, heap } = measured(wrap(unit), 'application/json');

    expect(facts).toMatchObject({ json: 'array' });
    expect(cpu).toBeLessThan(HOSTILE_FILE_CPU_MS);
    // Building the values took hundreds of MiB; a scan that builds none takes a few.
    expect(heap).toBeLessThan(64 * 1024 * 1024);
  });

  it('checks a JSON object of millions of keys in little CPU and almost no heap', () => {
    const keys: string[] = [];

    for (let key = 0; key < 3_000_000; key += 1) keys.push(`"k${String(key)}":0`);

    const bytes = new TextEncoder().encode(`{${keys.join(',')}}`);
    const { facts, cpu, heap } = measured(bytes, 'application/json');

    expect(facts).toMatchObject({ json: 'object', entries: 3_000_000 });
    expect(cpu).toBeLessThan(HOSTILE_FILE_CPU_MS);
    expect(heap).toBeLessThan(64 * 1024 * 1024);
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
