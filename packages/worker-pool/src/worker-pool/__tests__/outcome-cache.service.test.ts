import { describe, expect, it } from 'vitest';
import { OutcomeCache } from '../outcome-cache.service.js';

type Outcome = { text: string } | { failure: string };

function cache() {
  return new OutcomeCache<Outcome>({
    maxEntries: 3,
    maxSize: 100,
    sizeOf: (outcome) => ('text' in outcome ? outcome.text.length : 0),
  });
}

describe('the outcome cache', () => {
  it('returns what was kept, a failure too', () => {
    const kept = cache();

    kept.set({ key: 'a', outcome: { text: 'hello' } });
    kept.set({ key: 'b', outcome: { failure: 'unreadable' } });

    expect(kept.get('a')).toEqual({ text: 'hello' });
    expect(kept.get('b')).toEqual({ failure: 'unreadable' });
    expect(kept.get('c')).toBeUndefined();
  });

  it('drops the least recently used past its entry bound', () => {
    const kept = cache();

    for (const key of ['a', 'b', 'c']) kept.set({ key, outcome: { text: key } });

    kept.get('a');
    kept.set({ key: 'd', outcome: { text: 'd' } });

    expect(kept.entries).toBe(3);
    expect(kept.get('b')).toBeUndefined();
    expect(kept.get('a')).toBeDefined();
  });

  it('drops the least recently used past its size bound', () => {
    const kept = cache();

    kept.set({ key: 'a', outcome: { text: 'x'.repeat(60) } });
    kept.set({ key: 'b', outcome: { text: 'y'.repeat(60) } });

    expect(kept.get('a')).toBeUndefined();
    expect(kept.size).toBe(60);
  });

  it('does not keep a result larger than the whole budget, and holds what it had', () => {
    const kept = cache();

    kept.set({ key: 'a', outcome: { text: 'x' } });
    kept.set({ key: 'big', outcome: { text: 'y'.repeat(101) } });

    expect(kept.get('big')).toBeUndefined();
    expect(kept.get('a')).toEqual({ text: 'x' });
  });

  it('counts a key once when it is kept again', () => {
    const kept = cache();

    kept.set({ key: 'a', outcome: { text: 'x'.repeat(50) } });
    kept.set({ key: 'a', outcome: { text: 'y'.repeat(70) } });

    expect(kept.entries).toBe(1);
    expect(kept.size).toBe(70);
  });
});
