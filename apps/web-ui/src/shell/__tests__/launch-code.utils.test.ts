import { describe, expect, it } from 'vitest';
import { readLaunchCode } from '../launch-code.utils.js';

const CODE = 'aB3_-'.repeat(8) + 'xyz';

describe('the launch code in an address fragment', () => {
  it('is read from `#code=<43 characters>`', () => {
    expect(CODE).toHaveLength(43);
    expect(readLaunchCode({ hash: `#code=${CODE}` })).toBe(CODE);
  });

  it.each([
    ['no fragment', ''],
    ['an empty fragment', '#'],
    ['another key', `#token=${CODE}`],
    ['a code that is too short', `#code=${CODE.slice(1)}`],
    ['a code that is too long', `#code=${CODE}x`],
    ['a code with another alphabet', `#code=${CODE.slice(1)}!`],
    ['a code with an escaped space', `#code=${CODE.slice(1)}%20`],
    ['two codes', `#code=${CODE}&code=${CODE}`],
    ['a code and another pair', `#code=${CODE}&x=1`],
    ['a path-like fragment', `#/code=${CODE}`],
  ])('is nothing for %s', (_name, hash) => {
    expect(readLaunchCode({ hash })).toBeUndefined();
  });
});
