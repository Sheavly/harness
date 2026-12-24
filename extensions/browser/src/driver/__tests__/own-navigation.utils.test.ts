import { describe, expect, it } from 'vitest';
import { isOwnNavigation } from '../own-navigation.utils.js';

const DRIVEN = 'http://127.0.0.1:4000/app';

describe('which navigation is the agent own', () => {
  it('is the GET with no body to the address the driver sent the page to', () => {
    expect(isOwnNavigation({ drivenUrl: DRIVEN, url: DRIVEN, method: 'GET', hasBody: false })).toBe(
      true,
    );
    expect(
      isOwnNavigation({
        drivenUrl: DRIVEN,
        url: 'HTTP://127.0.0.1:4000/app',
        method: 'GET',
        hasBody: false,
      }),
    ).toBe(true);
  });

  it.each([
    ['a POST to the same address', 'POST', true],
    ['a GET that carries a body', 'GET', true],
    ['a PUT with no body', 'PUT', false],
    ['a HEAD with no body', 'HEAD', false],
  ])('is not %s', (_name, method, hasBody) => {
    expect(isOwnNavigation({ drivenUrl: DRIVEN, url: DRIVEN, method, hasBody })).toBe(false);
  });

  it.each(['http://127.0.0.1:4000/other', 'http://127.0.0.1:4001/app', 'not an address'])(
    'is not another address (%s)',
    (url) => {
      expect(isOwnNavigation({ drivenUrl: DRIVEN, url, method: 'GET', hasBody: false })).toBe(
        false,
      );
    },
  );
});
