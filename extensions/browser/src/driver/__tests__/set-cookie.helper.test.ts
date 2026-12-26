import { describe, expect, it } from 'vitest';
import {
  isPartitionedSetCookie,
  parseSetCookie,
  withoutPartitionedCookies,
} from '../set-cookie.helper.js';

const NOW = 1_800_000_000;
const parse = (header: string, url = 'https://shop.example/login/start') =>
  parseSetCookie({ header, url, nowSeconds: NOW });

describe('the cookie a redirect response sets', () => {
  it('is the cookie of the host that sent it, with the page folder as its path and Lax', () => {
    expect(parse('sid=abc')).toEqual({
      name: 'sid',
      value: 'abc',
      domain: 'shop.example',
      path: '/login',
      expires: -1,
      httpOnly: false,
      secure: false,
      sameSite: 'Lax',
    });
  });

  it('keeps its path, HttpOnly, Secure and SameSite', () => {
    expect(parse('sid=abc; Path=/app; HttpOnly; Secure; SameSite=Strict')).toMatchObject({
      path: '/app',
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
    });
  });

  it('counts Max-Age from now, ahead of Expires, and a zero or negative one deletes it', () => {
    const header = 'a=1; Max-Age=60; Expires=Wed, 21 Oct 2026 07:28:00 GMT';

    expect(parse(header)?.expires).toBe(NOW + 60);
    expect(parse('a=1; Max-Age=0')?.expires).toBe(1);
    expect(parse('a=1; Max-Age=-5')?.expires).toBe(1);
  });

  it('reads an Expires date, and one in 1970 is as good as gone', () => {
    // 2026-10-21 07:28:00 UTC, in seconds.
    expect(parse('a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT')?.expires).toBe(1_792_567_680);
    expect(parse('a=1; Expires=Thu, 01 Jan 1970 00:00:01 GMT')?.expires).toBe(1);
  });

  it('lives no longer than a browser lets a cookie, whatever the server asks for', () => {
    const latest = NOW + 400 * 24 * 60 * 60;

    expect(parse('a=1; Max-Age=999999999999')?.expires).toBe(latest);
    expect(parse('a=1; Max-Age=34560001')?.expires).toBe(latest);
    expect(parse('a=1; Max-Age=34560000')?.expires).toBe(latest);
    expect(parse('a=1; Max-Age=34559999')?.expires).toBe(latest - 1);
    expect(parse('a=1; Expires=Fri, 31 Dec 9999 23:59:59 GMT')?.expires).toBe(latest);
  });

  it('never reaches another host: a Domain attribute is ignored, the cookie stays on the sender', () => {
    expect(parse('a=1; Domain=example')?.domain).toBe('shop.example');
    expect(parse('a=1; Domain=.com')?.domain).toBe('shop.example');
    expect(parse('a=1; Domain=evil.test')?.domain).toBe('shop.example');
  });

  it.each([
    ['a Secure cookie from a page that is not https', 'a=1; Secure', 'http://shop.example/'],
    ['SameSite=None without Secure', 'a=1; SameSite=None', 'https://shop.example/'],
    ['a __Secure- cookie that is not Secure', '__Secure-a=1', 'https://shop.example/'],
    ['a __Host- cookie with a path', '__Host-a=1; Secure; Path=/x', 'https://shop.example/'],
    [
      'a __Host- cookie with a Domain',
      '__Host-a=1; Secure; Domain=shop.example',
      'https://shop.example/',
    ],
    ['a cookie without a name', '=1', 'https://shop.example/'],
    ['a cookie without an equals sign', 'justaname', 'https://shop.example/'],
    ['a name with a separator', 'a b=1', 'https://shop.example/'],
    ['a line break in the header', 'a=1\r\nSet-Cookie: b=2', 'https://shop.example/'],
    ['a control character', 'a=1\u0000', 'https://shop.example/'],
    ['a header over the size limit', `a=${'x'.repeat(5000)}`, 'https://shop.example/'],
    ['a page that is not http or https', 'a=1', 'ftp://shop.example/'],
    ['an address that is no address', 'a=1', 'not a url'],
  ])('refuses %s', (_why, header, url) => {
    expect(parse(header, url)).toBeNull();
  });

  it('accepts a __Host- cookie that keeps its promise and SameSite=None with Secure', () => {
    expect(parse('__Host-a=1; Secure; Path=/')).toMatchObject({ name: '__Host-a', secure: true });
    expect(parse('a=1; Secure; SameSite=None')).toMatchObject({ sameSite: 'None' });
  });
});

describe('a partitioned cookie in a response the driver hands over', () => {
  it.each([
    ['a plain one', 'a=1', false],
    ['one with attributes', 'a=1; Path=/; Secure; SameSite=None', false],
    ['one that is partitioned', 'a=1; Secure; Partitioned; SameSite=None', true],
    ['one that names it in another case', 'a=1; secure; PARTITIONED', true],
    ['one whose name says so', 'partitioned=1; Path=/', false],
  ])('is told apart: %s', (_name, header, partitioned) => {
    expect(isPartitionedSetCookie(header)).toBe(partitioned);
  });

  it('is left out, and the others are kept in their order', () => {
    expect(
      withoutPartitionedCookies(['a=1', 'b=2; Partitioned; Secure; SameSite=None', 'c=3; Path=/']),
    ).toEqual(['a=1', 'c=3; Path=/']);
  });
});
