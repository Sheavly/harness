import { describe, expect, it } from 'vitest';
import { isJsonContentType } from '../content-type.utils.js';

describe('a JSON content type', () => {
  it.each([
    'application/json',
    'Application/JSON',
    'application/json; charset=utf-8',
    '  application/json  ;charset=utf-8',
  ])('is %s', (contentType) => {
    expect(isJsonContentType({ contentType })).toBe(true);
  });

  it.each([
    '',
    'text/plain',
    'application/jsonx',
    'xapplication/json',
    'application/x-www-form-urlencoded',
    'text/plain; application/json',
    'application/json-seq',
  ])('is not %s', (contentType) => {
    expect(isJsonContentType({ contentType })).toBe(false);
  });
});
