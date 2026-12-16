import { describe, expect, it } from 'vitest';
import { checkRequest } from '../request-checks.utils.js';

const PORT = 4821;
const HOST = `127.0.0.1:${PORT}`;
const ORIGIN = `http://${HOST}`;

function upgrade(params: { url?: string; method?: string; headers?: string[] }) {
  const { url = '/?token=t', method = 'GET', headers = ['Host', HOST, 'Origin', ORIGIN] } = params;

  return checkRequest({ method, url, rawHeaders: headers, port: PORT, upgrade: true });
}

describe('the hot-update socket class', () => {
  it('is what an upgrade for the root is, with the query kept apart and a session needed', () => {
    expect(upgrade({})).toEqual({
      allowed: true,
      request: {
        routeClass: 'dev-socket',
        path: '/',
        query: '?token=t',
        sessionRequired: true,
      },
    });
  });

  it('takes Sec-Fetch-Site when it is same-origin, and none at all, as Chrome sends none', () => {
    expect(upgrade({ headers: ['Host', HOST, 'Origin', ORIGIN] }).allowed).toBe(true);
    expect(
      upgrade({ headers: ['Host', HOST, 'Origin', ORIGIN, 'Sec-Fetch-Site', 'same-origin'] })
        .allowed,
    ).toBe(true);
  });

  it.each([
    ['a foreign Host', ['Host', 'evil.test', 'Origin', ORIGIN]],
    ['two Hosts', ['Host', HOST, 'Host', HOST, 'Origin', ORIGIN]],
    ['no Origin', ['Host', HOST]],
    ['a foreign Origin', ['Host', HOST, 'Origin', 'http://evil.test']],
    ['a null Origin', ['Host', HOST, 'Origin', 'null']],
    ['two Origins', ['Host', HOST, 'Origin', ORIGIN, 'Origin', ORIGIN]],
    ['a cross-site fetch', ['Host', HOST, 'Origin', ORIGIN, 'Sec-Fetch-Site', 'cross-site']],
    ['a same-site fetch', ['Host', HOST, 'Origin', ORIGIN, 'Sec-Fetch-Site', 'same-site']],
    ['a navigation fetch', ['Host', HOST, 'Origin', ORIGIN, 'Sec-Fetch-Site', 'none']],
    [
      'two fetch-site values',
      [
        'Host',
        HOST,
        'Origin',
        ORIGIN,
        'Sec-Fetch-Site',
        'same-origin',
        'Sec-Fetch-Site',
        'same-origin',
      ],
    ],
  ])('is refused for %s', (_name, headers) => {
    expect(upgrade({ headers }).allowed).toBe(false);
  });

  it.each([
    ['another path', '/x'],
    ['an API path', '/api/conversations'],
    ['the exchange path', '/session'],
    ['a longer path', '/a/b'],
    ['a dot segment', '/a/../?token=t'],
    ['an absolute-form target', 'http://127.0.0.1:4821/'],
  ])('is refused for %s', (_name, url) => {
    expect(upgrade({ url }).allowed).toBe(false);
  });

  it.each(['POST', 'PUT', 'DELETE', 'QUERY', 'HEAD', 'OPTIONS'])('is refused for %s', (method) => {
    expect(upgrade({ method }).allowed).toBe(false);
  });

  it('is never the class of a request that is not an upgrade', () => {
    const page = checkRequest({
      method: 'GET',
      url: '/',
      rawHeaders: ['Host', HOST, 'Origin', ORIGIN],
      port: PORT,
    });

    expect(page.allowed && page.request.routeClass).toBe('page');
    expect(page.allowed && page.request.sessionRequired).toBe(false);
  });

  it('is refused for a path that is not the root even when it would be a page', () => {
    const page = checkRequest({
      method: 'GET',
      url: '/src/main.tsx',
      rawHeaders: ['Host', HOST, 'Origin', ORIGIN],
      port: PORT,
      upgrade: true,
    });

    expect(page.allowed).toBe(false);
  });
});
