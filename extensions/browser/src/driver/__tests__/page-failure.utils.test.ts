import { describe, expect, it } from 'vitest';
import {
  DownloadRefusedError,
  NoReachableAddressError,
  ResponseLimitError,
  UntrackedConnectionError,
} from '../driver.errors.js';
import { isPageFailure } from '../page-failure.utils.js';

/** A socket error as Node makes one. */
function socketError(code: string): Error {
  return Object.assign(new Error(`connect ${code} 127.0.0.1:5193`), { code });
}

describe('isPageFailure', () => {
  it.each([
    ['a server that is not running', new TypeError('fetch failed')],
    ['a socket refused', socketError('ECONNREFUSED')],
    ['a name that does not resolve', socketError('ENOTFOUND')],
    ['a request that took too long', new DOMException('too slow', 'TimeoutError')],
    ['a request the page gave up', new DOMException('gone', 'AbortError')],
    ['a download', new DownloadRefusedError()],
    ['a response past the limit', new ResponseLimitError()],
    ['an address that may not be reached', new NoReachableAddressError()],
  ])('is true for %s', (_name, failure) => {
    expect(isPageFailure(failure)).toBe(true);
  });

  it.each([
    ['a mistake in our code', new TypeError('cannot read properties of undefined')],
    ['any other error', new Error('the check broke')],
    ['an error with another code', socketError('ERR_INVALID_ARG_TYPE')],
    ['a connection that was not tracked', new UntrackedConnectionError()],
    ['what is no error', 'fetch failed'],
  ])('is false for %s', (_name, failure) => {
    expect(isPageFailure(failure)).toBe(false);
  });
});
