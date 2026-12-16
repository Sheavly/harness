import { describe, expect, it } from 'vitest';
import { DevServerError } from '../../errors/gateway.errors.js';
import { parseDevServerUrl } from '../dev-server-target.utils.js';

describe('the dev server the gateway may proxy to', () => {
  it.each([
    [
      '127.0.0.1',
      'http://127.0.0.1:5173',
      { host: '127.0.0.1', port: 5173, hostHeader: '127.0.0.1:5173' },
    ],
    [
      'localhost',
      'http://localhost:5173/',
      { host: 'localhost', port: 5173, hostHeader: 'localhost:5173' },
    ],
    [
      'the IPv6 loopback',
      'http://[::1]:5173',
      { host: '::1', port: 5173, hostHeader: '[::1]:5173' },
    ],
  ])('is accepted on %s with a port', (_name, url, target) => {
    expect(parseDevServerUrl({ url })).toEqual(target);
  });

  it.each([
    ['another host', 'http://evil.test:5173'],
    ['a host that starts like the address', 'http://127.0.0.1.evil.test:5173'],
    ['a private address', 'http://192.168.1.10:5173'],
    ['every address', 'http://0.0.0.0:5173'],
    ['https', 'https://127.0.0.1:5173'],
    ['another scheme', 'ws://127.0.0.1:5173'],
    ['no port', 'http://127.0.0.1'],
    ['user information', 'http://user:pw@127.0.0.1:5173'],
    ['a path', 'http://127.0.0.1:5173/app'],
    ['a query', 'http://127.0.0.1:5173/?x=1'],
    ['a fragment', 'http://127.0.0.1:5173/#x'],
    ['a string that is no URL', 'not a url'],
    ['an empty string', ''],
  ])('is refused for %s, with a message that names no value', (_name, url) => {
    let thrown: unknown;

    try {
      parseDevServerUrl({ url });
    } catch (caughtError) {
      thrown = caughtError;
    }

    expect(thrown).toBeInstanceOf(DevServerError);
    expect((thrown as Error).message).not.toContain(url === '' ? '\u0000' : url);
  });
});
