import { describe, expect, it } from 'vitest';
import { runEvery } from '../run-every.helper.js';

describe('runEvery', () => {
  it('runs every step in order, and a step that throws does not skip the ones after it', async () => {
    const ran: string[] = [];

    await expect(
      runEvery([
        () => {
          ran.push('first');
          throw new Error('first failed');
        },
        async () => {
          ran.push('second');
        },
      ]),
    ).rejects.toThrow('first failed');
    expect(ran).toEqual(['first', 'second']);
  });

  it('throws the first failure when several steps fail, and nothing when none does', async () => {
    await expect(
      runEvery([
        () => Promise.reject(new Error('first failed')),
        () => Promise.reject(new Error('second failed')),
      ]),
    ).rejects.toThrow('first failed');
    await expect(runEvery([() => undefined])).resolves.toBeUndefined();
  });
});
