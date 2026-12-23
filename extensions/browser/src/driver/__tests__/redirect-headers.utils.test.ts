import { describe, expect, it } from 'vitest';
import { redirectedHeaders, withoutCookie } from '../redirect-headers.utils.js';

const PAGE_HEADERS = {
  accept: 'text/html',
  'accept-language': 'en-US',
  'user-agent': 'Chrome',
  'sec-fetch-mode': 'cors',
  'sec-ch-ua': '"Chrome"',
  authorization: 'Bearer SECRET',
  'proxy-authorization': 'Basic SECRET',
  cookie: 'sid=A',
  'x-secret': 'SECRET',
  'x-api-key': 'SECRET',
  referer: 'https://a.example/private/page?token=SECRET',
  origin: 'https://a.example',
};

describe('the cookie of a request', () => {
  it('is dropped whatever its case, and nothing else is', () => {
    expect(withoutCookie({ Cookie: 'a=1', accept: 'x', COOKIE: 'b=2' })).toEqual({ accept: 'x' });
  });
});

describe('the headers a redirect is followed with', () => {
  it('are the same within one origin, credentials included', () => {
    expect(
      redirectedHeaders({
        headers: PAGE_HEADERS,
        from: 'https://a.example/one',
        to: 'https://a.example/two?x=1',
      }),
    ).toEqual(PAGE_HEADERS);
  });

  it.each([
    ['another host', 'https://b.example/'],
    ['another port', 'https://a.example:8443/'],
    ['another scheme', 'http://a.example/'],
  ])('leave every credential and every header the page set behind for %s', (_why, to) => {
    const sent = redirectedHeaders({ headers: PAGE_HEADERS, from: 'https://a.example/', to });
    const names = Object.keys(sent);

    for (const secret of [
      'authorization',
      'proxy-authorization',
      'cookie',
      'x-secret',
      'x-api-key',
    ]) {
      expect(names, secret).not.toContain(secret);
    }

    expect(JSON.stringify(sent)).not.toContain('SECRET');
    expect(sent).toMatchObject({
      accept: 'text/html',
      'accept-language': 'en-US',
      'user-agent': 'Chrome',
      'sec-fetch-mode': 'cors',
      'sec-ch-ua': '"Chrome"',
    });
  });

  it('cuts the referer to its origin, and says the origin of the request is null', () => {
    const sent = redirectedHeaders({
      headers: PAGE_HEADERS,
      from: 'https://a.example/',
      to: 'https://b.example/',
    });

    expect(sent).toMatchObject({ referer: 'https://a.example/', origin: 'null' });
    expect(JSON.stringify(sent)).not.toContain('private');
    expect(JSON.stringify(sent)).not.toContain('token');
  });

  it('sends no referer at all when the redirect leaves https for http', () => {
    const sent = redirectedHeaders({
      headers: PAGE_HEADERS,
      from: 'https://a.example/',
      to: 'http://b.example/',
    });

    expect(Object.keys(sent)).not.toContain('referer');
  });

  it('reads the names of headers whatever their case', () => {
    const sent = redirectedHeaders({
      headers: { Authorization: 'Bearer SECRET', Accept: 'x', 'X-Secret': 'SECRET', Cookie: 'a=1' },
      from: 'https://a.example/',
      to: 'https://b.example/',
    });

    expect(sent).toEqual({ Accept: 'x' });
  });

  it('sends nothing when an address is not an address', () => {
    expect(
      redirectedHeaders({ headers: PAGE_HEADERS, from: 'nonsense', to: 'https://b.example/' }),
    ).toEqual({});
  });
});
