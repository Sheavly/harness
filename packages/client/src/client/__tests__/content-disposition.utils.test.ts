import { describe, expect, it } from 'vitest';
import { fileNameOf } from '../content-disposition.utils.js';

describe('the file name of a Content-Disposition', () => {
  it.each([
    ["attachment; filename*=UTF-8''pixel.png", 'pixel.png'],
    ["attachment; filename*=UTF-8''a%20b%C3%A9.png", 'a bé.png'],
    ["attachment; filename*=UTF-8''%22%27", '"\''],
    ["inline; FILENAME*=utf-8''x.png", 'x.png'],
    ["attachment; filename*=UTF-8''a%20b.png; size=3", 'a b.png'],
    ["attachment; filename*=UTF-8''100%.png", '100%.png'],
    ["attachment; filename*=UTF-8''100%zz%4.png", '100%zz%4.png'],
    ['attachment; filename="plain.png"', 'plain.png'],
    ['attachment; filename="a\\"b.png"', 'a"b.png'],
    ['attachment; filename=bare.png; size=3', 'bare.png'],
    ['attachment', undefined],
    [null, undefined],
  ])('reads %s as %s', (header, expected) => {
    expect(fileNameOf(header)).toBe(expected);
  });

  it('never throws for a malformed UTF-8 sequence: it becomes U+FFFD', () => {
    expect(fileNameOf("attachment; filename*=UTF-8''a%FFb")).toBe('a\uFFFDb');
  });

  it('keeps characters above U+00FF, as percent-encoded bytes or as they are', () => {
    expect(fileNameOf("attachment; filename*=UTF-8''%E6%97%A5%E6%9C%AC.png")).toBe('日本.png');
    expect(fileNameOf("attachment; filename*=UTF-8''日本😀.png")).toBe('日本😀.png');
  });
});

describe('the file name as a safe display name', () => {
  it.each([
    ["attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd", 'passwd'],
    ["attachment; filename*=UTF-8''C%3A%5CUsers%5Cme%5Cnote.txt", 'note.txt'],
    ["attachment; filename*=UTF-8''a%2F", 'a'],
    ["attachment; filename*=UTF-8''a%00b%0D%0Ac.png", 'abc.png'],
    ["attachment; filename*=UTF-8''gnp.%E2%80%AEexe", 'gnp.exe'],
    ["attachment; filename*=UTF-8''%E2%81%A6x%E2%81%A9", 'x'],
  ])('reads %s as %s', (header, expected) => {
    expect(fileNameOf(header)).toBe(expected);
  });

  it.each([
    "attachment; filename*=UTF-8''.",
    "attachment; filename*=UTF-8''..",
    "attachment; filename*=UTF-8''%2F",
    "attachment; filename*=UTF-8''%00",
    'attachment; filename=".."',
  ])('has no name for %s', (header) => {
    expect(fileNameOf(header)).toBeUndefined();
  });

  it('caps the length of the name', () => {
    const name = fileNameOf(`attachment; filename*=UTF-8''${'a'.repeat(1000)}`);

    expect(name).toHaveLength(255);
  });
});

describe('which filename parameter is read', () => {
  it('prefers filename* over a plain filename beside it, in either order', () => {
    expect(
      fileNameOf('attachment; filename="fallback.png"; filename*=UTF-8\'\'real%20name.png'),
    ).toBe('real name.png');
    expect(fileNameOf('attachment; filename="fallback.png"; filename*=UTF-8\'\'%2E%2E')).toBe(
      'fallback.png',
    );
  });

  it('reads only the UTF-8 charset, and falls back to the plain name for another', () => {
    expect(fileNameOf("attachment; filename*=ISO-8859-1''caf%E9.png")).toBeUndefined();
    expect(fileNameOf('attachment; filename="caf_.png"; filename*=ISO-8859-1\'\'caf%E9.png')).toBe(
      'caf_.png',
    );
  });
});
