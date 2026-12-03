import { describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { countLines, decodeChunks, decodeText, normalizeLineBreaks } from '../decode.utils.js';

const utf8 = (text: string) => new TextEncoder().encode(text);

describe('decodeText', () => {
  it('reads UTF-8 and says it had no byte order mark', () => {
    expect(decodeText(utf8('héllo ✓ 日本'))).toEqual({ text: 'héllo ✓ 日本', encoding: 'utf-8' });
  });

  it('strips a UTF-8 byte order mark from the text and says so', () => {
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('a,b')]);

    expect(decodeText(bytes)).toEqual({ text: 'a,b', encoding: 'utf-8-bom' });
  });

  it.each([
    ['an overlong sequence', [0xc0, 0xaf]],
    ['a lone continuation byte', [0x80]],
    ['a truncated character at the end', [0x61, 0xe2, 0x82]],
    ['a surrogate encoded as UTF-8', [0xed, 0xa0, 0x80]],
    ['a byte that is never UTF-8', [0xff, 0x61]],
  ])('refuses %s as invalid UTF-8 and never repairs it', (_label, bytes) => {
    expect(() => decodeText(Uint8Array.from(bytes))).toThrow(AttachmentError);
    expect(() => decodeText(Uint8Array.from(bytes))).toThrow(/not valid UTF-8/);
  });

  it('refuses a NUL byte, naming binary data and UTF-16', () => {
    expect(() => decodeText(utf8('abc\u0000def'))).toThrow(/NUL bytes.*UTF-16/);
  });

  it('refuses other binary control characters but allows tab, breaks, form feed and escape', () => {
    expect(() => decodeText(utf8('a\u0001b'))).toThrow(/control characters/);
    expect(() => decodeText(utf8('a\u001Fb'))).toThrow(/control characters/);
    expect(decodeText(utf8('a\tb\r\nc\fd\u001B[31m')).text).toBe('a\tb\r\nc\fd\u001B[31m');
  });

  it.each([
    ['little-endian', [0xff, 0xfe, 0x61, 0x00]],
    ['big-endian', [0xfe, 0xff, 0x00, 0x61]],
    ['UTF-32', [0xff, 0xfe, 0x00, 0x00, 0x61, 0x00, 0x00, 0x00]],
  ])(
    'refuses a UTF-16 file with a byte order mark (%s) with a message that says what to do',
    (_l, bytes) => {
      expect(() => decodeText(Uint8Array.from(bytes))).toThrow(/UTF-16.*save it as UTF-8/);
    },
  );

  it('refuses UTF-16 without a byte order mark, which holds NULs, and never guesses its encoding', () => {
    const wide = Uint8Array.from([0x61, 0x00, 0x62, 0x00]);

    expect(() => decodeText(wide)).toThrow(/NUL bytes/);
  });

  it('keeps a character whole when it straddles two pieces', () => {
    // 'é' is two bytes: place it across the 1 MiB piece boundary.
    const bytes = new Uint8Array(1_048_575 + 2);

    bytes.fill(0x61);
    bytes.set([0xc3, 0xa9], 1_048_575);

    const pieces = [...decodeChunks(bytes)];

    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join('').endsWith('é')).toBe(true);
    expect(pieces.join('')).toHaveLength(1_048_575 + 1);
  });

  it('decodes 32 MiB of one letter in a loose time bound', () => {
    const bytes = new Uint8Array(32 * 1024 * 1024).fill(0x61);
    const started = performance.now();
    const { text } = decodeText(bytes);

    expect(text).toHaveLength(bytes.length);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('line endings', () => {
  it('normalizes CRLF, lone CR and LF to LF', () => {
    expect(normalizeLineBreaks('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
  });

  it.each([
    ['', 0],
    ['one', 1],
    ['one\n', 1],
    ['a\nb', 2],
    ['a\r\nb\r\n', 2],
    ['a\rb\rc', 3],
    ['\n\n', 2],
  ])('counts the lines of %j as %i', (text, lines) => {
    expect(countLines(text)).toBe(lines);
  });

  it('counts a 32 MiB single line as one line quickly', () => {
    expect(countLines('a'.repeat(32 * 1024 * 1024))).toBe(1);
  });
});
