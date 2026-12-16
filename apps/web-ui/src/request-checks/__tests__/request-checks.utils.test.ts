import { describe, expect, it } from 'vitest';
import { checkRequest } from '../request-checks.utils.js';

const PORT = 4821;
const HOST = `127.0.0.1:${PORT}`;
const ORIGIN = `http://${HOST}`;

function check(params: { method?: string; url?: string; headers?: string[] }) {
  const { method = 'GET', url = '/', headers = ['Host', HOST] } = params;

  return checkRequest({ method, url, rawHeaders: headers, port: PORT });
}

function apiWrite(extra: string[] = []) {
  return ['Host', HOST, 'Origin', ORIGIN, 'Sec-Fetch-Site', 'same-origin', ...extra];
}

describe('the target of a request', () => {
  it.each([
    ['an absolute-form target', 'http://evil.test/x'],
    ['a target with no leading slash', 'x'],
    ['a protocol-relative target', '//evil.test/x'],
    ['a dot-dot segment', '/api/a/../b'],
    ['a dot segment', '/api/./b'],
    ['an escaped dot', '/%2e%2e/x'],
    ['an escaped dot in upper case', '/%2E%2E/x'],
    ['an escaped slash', '/api/a%2fb'],
    ['an escaped slash in upper case', '/api/a%2Fb'],
    ['an escaped backslash', '/api/a%5cb'],
    ['an escaped NUL', '/api/a%00b'],
    ['an escaped control character', '/api/a%0ab'],
    ['an escaped DEL', '/api/a%7fb'],
    ['a backslash', '/api/a\\b'],
    ['a fragment mark', '/api/a#b'],
    ['a raw control character', '/api/a\u0001b'],
    ['a raw DEL', '/api/a\u007fb'],
    ['an empty segment', '/api//b'],
    ['a trailing slash after a segment', '/api/conversations/'],
    ['an escape in the query', '/api/x?name=a%2fb'],
    ['an escaped slash in an upload name', '/api/conversations/c1/attachments?name=a%2Fb.txt'],
    ['an escaped backslash in an upload name', '/api/conversations/c1/attachments?name=a%5Cb.txt'],
    ['an escaped line break in an upload name', '/api/conversations/c1/attachments?name=a%0Ab.txt'],
    ['an escaped NUL in an upload name', '/api/conversations/c1/attachments?name=a%00b.txt'],
    ['an escaped DEL in an upload name', '/api/conversations/c1/attachments?name=a%7Fb.txt'],
    ['a raw line break in an upload name', '/api/conversations/c1/attachments?name=a\nb.txt'],
    ['a target over the length limit', `/${'a'.repeat(2048)}`],
  ])('is refused for %s', (_name, url) => {
    expect(check({ url, headers: apiWrite() }).allowed).toBe(false);
  });

  it('is accepted at exactly the length limit, 2048 characters, and refused one more', () => {
    const atLimit = `/${'a'.repeat(2047)}`;
    const overLimit = `/${'a'.repeat(2048)}`;

    expect(atLimit).toHaveLength(2048);
    expect(check({ url: atLimit }).allowed).toBe(true);
    expect(overLimit).toHaveLength(2049);
    expect(check({ url: overLimit }).allowed).toBe(false);
  });

  it('counts the query string in the length limit', () => {
    const query = `?${'q'.repeat(2048 - '/api/x'.length - 1)}`;

    expect('/api/x'.length + query.length).toBe(2048);
    expect(check({ url: `/api/x${query}`, headers: apiWrite() }).allowed).toBe(true);
    expect(check({ url: `/api/x${query}q`, headers: apiWrite() }).allowed).toBe(false);
  });

  it('is accepted as a plain path with a query string, and split once', () => {
    const result = check({
      method: 'POST',
      url: '/api/conversations/c1/attachments?name=a.txt',
      headers: apiWrite(),
    });

    expect(result).toEqual({
      allowed: true,
      request: {
        routeClass: 'api-write',
        path: '/api/conversations/c1/attachments',
        query: '?name=a.txt',
        sessionRequired: true,
      },
    });
  });

  it('is accepted for the root', () => {
    expect(check({ url: '/' }).allowed).toBe(true);
  });
});

describe('the Host header', () => {
  it.each([
    ['another name', 'evil.test'],
    ['another name with the port', `evil.test:${PORT}`],
    ['localhost with the port', `localhost:${PORT}`],
    ['the address with another port', '127.0.0.1:1'],
    ['the address with no port', '127.0.0.1'],
    ['the address with a trailing dot', `127.0.0.1.:${PORT}`],
    ['a name that starts like the address', `127.0.0.1.evil.test:${PORT}`],
    ['user information before the address', `127.0.0.1@evil.test:${PORT}`],
    ['the address inside a longer name', `x127.0.0.1:${PORT}`],
    ['the IPv6 loopback', `[::1]:${PORT}`],
    ['an empty value', ''],
  ])('is refused for %s', (_name, host) => {
    expect(check({ headers: ['Host', host] }).allowed).toBe(false);
  });

  it('is refused when it is sent twice, even if both are right', () => {
    expect(check({ headers: ['Host', HOST, 'Host', HOST] }).allowed).toBe(false);
    expect(check({ headers: ['Host', HOST, 'host', 'evil.test'] }).allowed).toBe(false);
  });

  it('is refused when it is missing', () => {
    expect(check({ headers: [] }).allowed).toBe(false);
  });

  it('is accepted in any letter case of the header name', () => {
    expect(check({ headers: ['HOST', HOST] }).allowed).toBe(true);
  });
});

describe('the method', () => {
  it.each(['OPTIONS', 'PATCH', 'TRACE', 'CONNECT', 'get', 'query'])(
    'is refused on every class when it is %s',
    (method) => {
      expect(check({ method, url: '/', headers: apiWrite() }).allowed).toBe(false);
      expect(check({ method, url: '/api/x', headers: apiWrite() }).allowed).toBe(false);
      expect(check({ method, url: '/session', headers: apiWrite() }).allowed).toBe(false);
    },
  );

  it.each([
    ['POST', '/'],
    ['PUT', '/index.html'],
    ['DELETE', '/assets/app.js'],
    ['QUERY', '/'],
    ['GET', '/session'],
    ['PUT', '/session'],
    ['HEAD', '/api/health'],
    ['HEAD', '/session'],
  ])('%s is refused on %s', (method, url) => {
    expect(check({ method, url, headers: apiWrite() }).allowed).toBe(false);
  });
});

describe('the class of a request', () => {
  it.each([
    ['GET', '/', 'page', false],
    ['HEAD', '/', 'page', false],
    ['GET', '/assets/app.js', 'page', false],
    ['POST', '/session', 'login', false],
    ['DELETE', '/session', 'logout', true],
    ['GET', '/api/health', 'api-read', true],
    ['GET', '/api', 'api-read', true],
    ['POST', '/api/conversations', 'api-write', true],
    ['PUT', '/api/x/y', 'api-write', true],
    ['DELETE', '/api/conversations/c1', 'api-write', true],
    ['QUERY', '/api/conversations/c1/subscribe', 'api-write', true],
  ])('%s %s is %s and needs a session: %s', (method, url, routeClass, sessionRequired) => {
    const result = check({ method, url, headers: apiWrite() });

    expect(result.allowed && result.request.routeClass).toBe(routeClass);
    expect(result.allowed && result.request.sessionRequired).toBe(sessionRequired);
  });

  it('puts a path that only starts like the API in the page class', () => {
    const result = check({ url: '/apixyz' });

    expect(result.allowed && result.request.routeClass).toBe('page');
  });
});

describe('Sec-Fetch-Site', () => {
  it.each(['same-origin', 'none'])('lets a page navigation carry %s', (value) => {
    expect(check({ headers: ['Host', HOST, 'Sec-Fetch-Site', value] }).allowed).toBe(true);
  });

  it('lets a page navigation carry none at all, for a browser that sends no metadata', () => {
    expect(check({ headers: ['Host', HOST] }).allowed).toBe(true);
  });

  it.each(['cross-site', 'same-site', 'bogus', ''])(
    'refuses a page navigation that carries %j',
    (value) => {
      expect(check({ headers: ['Host', HOST, 'Sec-Fetch-Site', value] }).allowed).toBe(false);
    },
  );

  it('refuses two values, even when both are fine', () => {
    const headers = ['Host', HOST, 'Sec-Fetch-Site', 'none', 'Sec-Fetch-Site', 'none'];

    expect(check({ headers }).allowed).toBe(false);
  });

  it.each([
    ['GET', '/api/health'],
    ['POST', '/api/x'],
    ['POST', '/session'],
    ['DELETE', '/session'],
  ])('is required to be same-origin on %s %s', (method, url) => {
    const base = ['Host', HOST, 'Origin', ORIGIN];

    expect(
      check({ method, url, headers: [...base, 'Sec-Fetch-Site', 'same-origin'] }).allowed,
    ).toBe(true);

    for (const value of ['none', 'same-site', 'cross-site', '']) {
      expect(check({ method, url, headers: [...base, 'Sec-Fetch-Site', value] }).allowed).toBe(
        false,
      );
    }

    expect(check({ method, url, headers: base }).allowed).toBe(false);
  });
});

describe('Origin', () => {
  it.each([
    ['POST', '/api/x'],
    ['PUT', '/api/x'],
    ['DELETE', '/api/x'],
    ['QUERY', '/api/x'],
    ['POST', '/session'],
    ['DELETE', '/session'],
  ])('is required and must be the gateway origin on %s %s', (method, url) => {
    const base = ['Host', HOST, 'Sec-Fetch-Site', 'same-origin'];

    expect(check({ method, url, headers: [...base, 'Origin', ORIGIN] }).allowed).toBe(true);
    expect(check({ method, url, headers: base }).allowed).toBe(false);

    for (const origin of [
      'http://evil.test',
      'null',
      '',
      `http://localhost:${PORT}`,
      `http://127.0.0.1:${PORT + 1}`,
      `https://${HOST}`,
      `${ORIGIN}/`,
      ORIGIN.toUpperCase(),
    ]) {
      expect(check({ method, url, headers: [...base, 'Origin', origin] }).allowed).toBe(false);
    }
  });

  it('refuses two Origin headers, even when both are right', () => {
    const headers = apiWrite(['Origin', ORIGIN]);

    expect(check({ method: 'POST', url: '/api/x', headers }).allowed).toBe(false);
  });

  it('may be absent on an API read, but not foreign', () => {
    const base = ['Host', HOST, 'Sec-Fetch-Site', 'same-origin'];

    expect(check({ url: '/api/health', headers: base }).allowed).toBe(true);
    expect(check({ url: '/api/health', headers: [...base, 'Origin', ORIGIN] }).allowed).toBe(true);
    expect(
      check({ url: '/api/health', headers: [...base, 'Origin', 'http://evil.test'] }).allowed,
    ).toBe(false);
    expect(check({ url: '/api/health', headers: [...base, 'Origin', 'null'] }).allowed).toBe(false);
  });

  it('is not looked at for the page', () => {
    expect(check({ headers: ['Host', HOST, 'Origin', 'http://evil.test'] }).allowed).toBe(true);
  });
});
