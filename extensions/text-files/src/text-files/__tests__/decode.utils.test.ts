import { describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { checkText, countLines, decodeChunks, normalizePiece } from '../decode.utils.js';

const utf8 = (text: string) => new TextEncoder().encode(text);

describe('checkText', () => {
  it('reads UTF-8 and says it had no byte order mark', () => {
    const { body, encoding, characters } = checkText(utf8('héllo ✓ 日本'));

    expect(new TextDecoder().decode(body)).toBe('héllo ✓ 日本');
    expect(encoding).toBe('utf-8');
    expect(characters).toBe('héllo ✓ 日本'.length);
  });

  it('counts characters as UTF-16 code units: an emoji is two, as in a JavaScript string', () => {
    const text = 'a😀é日\u{10FFFF}';

    expect(checkText(utf8(text)).characters).toBe(text.length);
    expect(checkText(utf8(text)).characters).toBe(7);
  });

  it('drops a UTF-8 byte order mark from the body and from the count, and says so', () => {
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('a,b')]);
    const checked = checkText(bytes);

    expect(new TextDecoder().decode(checked.body)).toBe('a,b');
    expect(checked).toMatchObject({ encoding: 'utf-8-bom', characters: 3 });
  });

  it('keeps a body that is a view of the bytes, not a copy', () => {
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]);

    expect(checkText(bytes).body.buffer).toBe(bytes.buffer);
  });

  it.each([
    ['an overlong sequence', [0xc0, 0xaf]],
    ['a lone continuation byte', [0x80]],
    ['a truncated character at the end', [0x61, 0xe2, 0x82]],
    ['a surrogate encoded as UTF-8', [0xed, 0xa0, 0x80]],
    ['a byte that is never UTF-8', [0xff, 0x61]],
  ])('refuses %s as invalid UTF-8 and never repairs it', (_label, bytes) => {
    expect(() => checkText(Uint8Array.from(bytes))).toThrow(AttachmentError);
    expect(() => checkText(Uint8Array.from(bytes))).toThrow(/not valid UTF-8/);
  });

  it('refuses a NUL byte, naming binary data and UTF-16', () => {
    expect(() => checkText(utf8('abc\u0000def'))).toThrow(/NUL bytes.*UTF-16/);
  });

  it('refuses DEL and other binary control characters but allows tab, breaks, form feed and escape', () => {
    expect(() => checkText(utf8('a\u0001b'))).toThrow(/control characters/);
    expect(() => checkText(utf8('a\u001Fb'))).toThrow(/control characters/);
    expect(() => checkText(utf8('a\u007Fb'))).toThrow(/control characters/);
    expect(checkText(utf8('a\tb\r\nc\fd\u001B[31m')).characters).toBe(13);
  });

  it('allows C1 controls and noncharacters: the core presentation handles the first, and neither is binary', () => {
    expect(checkText(utf8('a\u0085b\uFFFEc\uFFFFd')).characters).toBe(7);
  });

  it.each([
    ['little-endian', [0xff, 0xfe, 0x61, 0x00]],
    ['big-endian', [0xfe, 0xff, 0x00, 0x61]],
    ['UTF-32', [0xff, 0xfe, 0x00, 0x00, 0x61, 0x00, 0x00, 0x00]],
  ])(
    'refuses a UTF-16 file with a byte order mark (%s) with a message that says what to do',
    (_l, bytes) => {
      expect(() => checkText(Uint8Array.from(bytes))).toThrow(/UTF-16.*save it as UTF-8/);
    },
  );

  it('refuses UTF-16 without a byte order mark, which holds NULs, and never guesses its encoding', () => {
    expect(() => checkText(Uint8Array.from([0x61, 0x00, 0x62, 0x00]))).toThrow(/NUL bytes/);
  });
});

describe('decodeChunks', () => {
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

  it('decodes a piece only when asked, so a reader that stops never decodes the rest', () => {
    const bytes = new Uint8Array(4 * 1_048_576).fill(0x61);

    // A bad byte in the last piece is never seen by a reader that stops after the first.
    bytes[bytes.length - 1] = 0xff;

    const pieces = decodeChunks(bytes);

    expect(pieces.next().value).toHaveLength(1_048_576);
    expect(() => [...pieces]).toThrow(/not valid UTF-8/);
  });

  it('refuses a control byte in a piece it decodes', () => {
    expect(() => [...decodeChunks(utf8('ab\u0000'))]).toThrow(/NUL bytes/);
  });
});

describe('normalizePiece', () => {
  it('makes CRLF and lone CR a line feed', () => {
    expect(normalizePiece({ piece: 'a\r\nb\rc\nd', afterCarriageReturn: false })).toBe(
      'a\nb\nc\nd',
    );
  });

  it('drops a line feed that completes a CRLF split across two pieces, and only then', () => {
    // The first piece ended in CR, which it already turned into a line feed.
    expect(normalizePiece({ piece: 'a\r', afterCarriageReturn: false })).toBe('a\n');
    expect(normalizePiece({ piece: '\nb', afterCarriageReturn: true })).toBe('b');
    expect(normalizePiece({ piece: '\n\nb', afterCarriageReturn: true })).toBe('\nb');
    expect(normalizePiece({ piece: '\rb', afterCarriageReturn: true })).toBe('\nb');
    expect(normalizePiece({ piece: '\nb', afterCarriageReturn: false })).toBe('\nb');
  });
});

describe('countLines', () => {
  it.each([
    ['', 0],
    ['one', 1],
    ['one\n', 1],
    ['a\nb', 2],
    ['a\r\nb\r\n', 2],
    ['a\rb\rc', 3],
    ['\n\n', 2],
    ['\r', 1],
    ['\r\n', 1],
    ['a\r\n\r\nb', 3],
  ])('counts the lines of %j as %i', (text, lines) => {
    expect(countLines(utf8(text))).toBe(lines);
  });
});
