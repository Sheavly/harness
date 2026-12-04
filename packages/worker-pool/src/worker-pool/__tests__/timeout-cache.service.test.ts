import { describe, expect, it } from 'vitest';
import { TimeoutCache } from '../timeout-cache.service.js';

function cacheAt(clock: { now: number }, maxEntries = 3) {
  return new TimeoutCache<string>({ ttlMs: 100, maxEntries, now: () => clock.now });
}

describe('the timeout cache', () => {
  it('returns what was remembered until its time to live is up', () => {
    const clock = { now: 0 };
    const cache = cacheAt(clock);

    cache.remember({ key: 'a', value: 'slow' });
    clock.now = 99;
    expect(cache.get('a')).toBe('slow');

    clock.now = 100;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.entries).toBe(0);
  });

  it('forgets a key on request', () => {
    const cache = cacheAt({ now: 0 });

    cache.remember({ key: 'a', value: 'slow' });
    cache.forget('a');

    expect(cache.get('a')).toBeUndefined();
  });

  it('drops the oldest past its bound', () => {
    const clock = { now: 0 };
    const cache = cacheAt(clock);

    for (const key of ['a', 'b', 'c', 'd']) {
      cache.remember({ key, value: key });
      clock.now += 1;
    }

    expect(cache.entries).toBe(3);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('d')).toBe('d');
  });

  it('drops what expired when it remembers something new', () => {
    const clock = { now: 0 };
    const cache = cacheAt(clock);

    cache.remember({ key: 'a', value: 'a' });
    cache.remember({ key: 'b', value: 'b' });
    clock.now = 150;
    cache.remember({ key: 'c', value: 'c' });

    expect(cache.entries).toBe(1);
  });

  it('starts the time to live again for a key remembered again', () => {
    const clock = { now: 0 };
    const cache = cacheAt(clock);

    cache.remember({ key: 'a', value: 'first' });
    clock.now = 80;
    cache.remember({ key: 'a', value: 'second' });
    clock.now = 150;

    expect(cache.get('a')).toBe('second');
    expect(cache.entries).toBe(1);
  });
});
