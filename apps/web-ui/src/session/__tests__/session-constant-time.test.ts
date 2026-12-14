import * as crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countingRandom } from '../../testing/counting-random.fake.js';
import { SessionStore } from '../session.service.js';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof crypto>();

  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const compare = vi.mocked(crypto.timingSafeEqual);

function storeWithSessions(count: number) {
  const store = new SessionStore({ now: () => 1_000, randomBytes: countingRandom() });
  const keys = Array.from(
    { length: count },
    () => store.exchange({ code: store.issueCode() }) ?? '',
  );

  compare.mockClear();

  return { store, keys };
}

function lengthsOfCall(index: number): number[] {
  return (compare.mock.calls[index] ?? []).map((argument) => argument.byteLength);
}

describe('comparing secrets', () => {
  beforeEach(() => {
    compare.mockClear();
  });

  it('compares a code in constant time over two buffers of equal length, whatever its own length', () => {
    const store = new SessionStore({ now: () => 1_000, randomBytes: countingRandom() });

    store.issueCode();
    compare.mockClear();

    for (const guess of ['', 'a', 'A'.repeat(43), 'A'.repeat(500)]) {
      expect(store.exchange({ code: guess })).toBeUndefined();
    }

    expect(compare).toHaveBeenCalledTimes(4);

    for (let call = 0; call < 4; call += 1) expect(lengthsOfCall(call)).toEqual([32, 32]);
  });

  it('compares a session key with every session, the match included and none skipped', () => {
    const { store, keys } = storeWithSessions(5);

    expect(store.authenticate({ sessionKey: keys[0] ?? '' })).toBe(true);
    expect(compare).toHaveBeenCalledTimes(5);
  });

  it('compares a key that matches nothing with every session as well', () => {
    const { store } = storeWithSessions(5);

    expect(store.authenticate({ sessionKey: 'A'.repeat(43) })).toBe(false);
    expect(compare).toHaveBeenCalledTimes(5);

    for (let call = 0; call < 5; call += 1) expect(lengthsOfCall(call)).toEqual([32, 32]);
  });

  it('compares equal-length buffers even for a key of the wrong length', () => {
    const { store } = storeWithSessions(2);

    expect(store.authenticate({ sessionKey: 'short' })).toBe(false);
    expect(store.authenticate({ sessionKey: 'A'.repeat(900) })).toBe(false);

    for (let call = 0; call < 4; call += 1) expect(lengthsOfCall(call)).toEqual([32, 32]);
  });
});
