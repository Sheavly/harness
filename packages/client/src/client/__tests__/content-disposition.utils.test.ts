import { describe, expect, it } from 'vitest';
import { fileNameOf } from '../content-disposition.utils.js';

describe('the file name of a Content-Disposition', () => {
  it.each([
    ["attachment; filename*=UTF-8''pixel.png", 'pixel.png'],
    ["attachment; filename*=UTF-8''a%20b%C3%A9.png", 'a bé.png'],
    ["attachment; filename*=UTF-8''%2F%22%27", '/"\''],
    ["inline; FILENAME*=utf-8''x.png", 'x.png'],
    ["attachment; filename*=UTF-8''a%20b.png; size=3", 'a b.png'],
    ["attachment; filename*=UTF-8''100%.png", '100%.png'],
    ['attachment; filename="plain.png"', undefined],
    ['attachment', undefined],
    [null, undefined],
  ])('reads %s as %s', (header, expected) => {
    expect(fileNameOf(header)).toBe(expected);
  });

  it('never throws for a malformed UTF-8 sequence: it becomes U+FFFD', () => {
    expect(fileNameOf("attachment; filename*=UTF-8''a%FFb")).toBe('a\uFFFDb');
  });
});
