import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { BackendTargetError } from '../../errors/gateway.errors.js';
import { BackendTarget } from '../backend-target.service.js';

const TOKEN = 'TOKEN-q8Zr1xV0pLw3nB7yKd2fHs9aUe5tGcJm4oXiN6vRb8E';

describe('the backend the gateway talks to', () => {
  it.each([
    ['http://127.0.0.1:4310', '127.0.0.1', 4310, '127.0.0.1:4310'],
    ['http://localhost:9', 'localhost', 9, 'localhost:9'],
    ['http://[::1]:4310', '::1', 4310, '[::1]:4310'],
    ['http://127.0.0.1', '127.0.0.1', 80, '127.0.0.1'],
    ['http://127.0.0.1:4310/some/path?x=1', '127.0.0.1', 4310, '127.0.0.1:4310'],
  ])('accepts %s on this machine, with its own Host', (url, host, port, hostHeader) => {
    const target = new BackendTarget({ url, token: TOKEN });

    expect(target.host).toBe(host);
    expect(target.port).toBe(port);
    expect(target.hostHeader).toBe(hostHeader);
  });

  it('keeps accepting localhost, which a backend started with SERVER_HOST=localhost publishes', () => {
    // A residual risk the security model names: the name resolves on either IP family. It stays
    // because the backend's discovery file carries whatever host it was told to listen on.
    expect(() => new BackendTarget({ url: 'http://localhost:4310', token: TOKEN })).not.toThrow();
    expect(() => new BackendTarget({ url: 'http://LOCALHOST:4310', token: TOKEN })).not.toThrow();
  });

  it('finds the token in a header value and not in a near miss', () => {
    const target = new BackendTarget({ url: 'http://127.0.0.1:4310', token: TOKEN });

    expect(target.appearsIn(`attachment; filename="${TOKEN}"`)).toBe(true);
    expect(target.appearsIn(TOKEN)).toBe(true);
    expect(target.appearsIn(TOKEN.slice(0, -1))).toBe(false);
    expect(target.appearsIn('')).toBe(false);
  });

  it.each([
    ['another machine', 'http://192.168.1.5:4310'],
    ['a public name', 'http://example.com:4310'],
    ['a name that starts like localhost', 'http://localhost.evil.test:4310'],
    ['a name that ends like the address', 'http://evil.127.0.0.1.test:4310'],
    ['the any address', 'http://0.0.0.0:4310'],
    ['TLS', 'https://127.0.0.1:4310'],
    ['another scheme', 'ftp://127.0.0.1:4310'],
    ['user information', 'http://user:pass@127.0.0.1:4310'],
    ['a user name alone', 'http://user@127.0.0.1:4310'],
    ['a relative URL', '/api'],
    ['an empty string', ''],
    ['garbage', 'not a url'],
  ])('refuses %s, so the token never goes there', (_name, url) => {
    expect(() => new BackendTarget({ url, token: TOKEN })).toThrow(BackendTargetError);
  });

  it('refuses an empty token', () => {
    expect(() => new BackendTarget({ url: 'http://127.0.0.1:4310', token: '' })).toThrow(
      BackendTargetError,
    );
  });

  it('refuses with a message that holds neither the URL nor the token', () => {
    for (const [url, token] of [
      ['http://secret-host.test:4310', TOKEN],
      ['http://127.0.0.1:4310', ''],
    ] as const) {
      try {
        new BackendTarget({ url, token });
        expect.unreachable();
      } catch (caughtError) {
        const text = `${String(caughtError)} ${(caughtError as Error).stack ?? ''}`;

        expect(text).not.toContain(TOKEN);
        expect(text).not.toContain('secret-host');
      }
    }
  });

  it('puts the token in one header and only when asked, leaving the others alone', () => {
    const target = new BackendTarget({ url: 'http://127.0.0.1:4310', token: TOKEN });
    const headers = { accept: 'application/json' };

    expect(target.withAuthorization({ headers })).toEqual({
      accept: 'application/json',
      authorization: `Bearer ${TOKEN}`,
    });
    expect(headers).toEqual({ accept: 'application/json' });
  });

  it('shows neither the token nor the URL when printed, serialised, inspected or enumerated', () => {
    const target = new BackendTarget({ url: 'http://127.0.0.1:4310', token: TOKEN });
    const shown = [
      JSON.stringify(target),
      JSON.stringify({ wrapped: target }),
      String(target),
      target.toString(),
      inspect(target),
      inspect({ wrapped: target }, { depth: 5, showHidden: true }),
      Object.keys(target).join(),
      JSON.stringify(Object.entries(target)),
      JSON.stringify(Object.getOwnPropertyNames(target)),
    ].join('\n');

    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain('4310');
    expect(shown).toContain('BackendTarget');
  });
});
