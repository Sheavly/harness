import { describe, expect, it } from 'vitest';
import { headersTimeoutError } from '../../testing/migrate-stored.fake.js';
import { isHeadersTimeout } from '../migrate-stored.utils.js';

const cyclic: { cause?: unknown } = {};

cyclic.cause = cyclic;

describe('isHeadersTimeout', () => {
  it.each([
    ['the error fetch throws, with undici error as its cause', headersTimeoutError(), true],
    ['the undici error itself', { code: 'UND_ERR_HEADERS_TIMEOUT' }, true],
    [
      'a timeout deeper in the chain',
      { cause: { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } } },
      true,
    ],
    [
      'another undici code',
      new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
      false,
    ],
    ['a plain error', new Error('x'), false],
    ['a value that is no object', 'UND_ERR_HEADERS_TIMEOUT', false],
    ['nothing', undefined, false],
    ['a chain that loops', cyclic, false],
  ])('for %s answers %s', (_title, error, expected) => {
    expect(isHeadersTimeout(error)).toBe(expected);
  });
});
