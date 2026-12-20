import { describe, expect, it } from 'vitest';
import { PresenceRegistry as Registry } from '../presence-registry.service.js';
import { PresenceRoundsExceededError } from '../../errors/presence.errors.js';
import { fullUi, noReport, notifyingUi } from '../../testing/presence-world.fake.js';
import { MAX_PRESENCE_ROUNDS } from '../presence.constants.js';

/** A listener of `registry` that notes the count of subscribers it hears, and where its failures went. */
function counting(registry: Registry) {
  const heard: number[] = [];
  const reported: unknown[] = [];

  registry.onChange({
    listener: (presence) => heard.push(presence.subscribers),
    report: (error) => void reported.push(error),
  });

  return { heard, reported };
}

/** Whether every count is at least the one before: nothing was heard after a newer state. */
const neverBackwards = (heard: number[]) =>
  heard.every((count, index) => index === 0 || count >= heard[index - 1]!);

/** A listener of `registry` that notes the counts it hears and, the first time, attaches a second UI. */
function attachingOnce(registry: Registry) {
  const heard: number[] = [];

  registry.onChange({
    listener: (presence) => {
      heard.push(presence.subscribers);

      if (heard.length === 1) registry.attach(notifyingUi());
    },
    report: noReport,
  });

  return heard;
}

describe('a listener that changes presence in its own callback', () => {
  it('lets a listener after it end with the final state, and none hear an older one after a newer', () => {
    const registry = new Registry();
    const first = attachingOnce(registry);
    const later = counting(registry);

    registry.attach(fullUi());

    expect(registry.snapshot().subscribers).toBe(2);
    expect(later.heard.at(-1)).toBe(2);
    expect(neverBackwards(later.heard)).toBe(true);
    expect(first.at(-1)).toBe(2);
    expect(neverBackwards(first)).toBe(true);
  });

  it('tells a listener each state in order when it is the one that changes it, and the ones after it the last', () => {
    const registry = new Registry();
    const first = attachingOnce(registry);
    const later = counting(registry);

    registry.attach(fullUi());

    expect(first).toEqual([1, 2]);
    expect(later.heard).toEqual([2]);
  });

  it('may detach the UI it was told of: the ones after it end with the state it left', () => {
    const registry = new Registry();
    let detach: () => void = () => undefined;

    registry.onChange({
      listener: (presence) => {
        if (presence.subscribers === 2) detach();
      },
      report: noReport,
    });

    const later = counting(registry);

    detach = registry.attach(fullUi());
    registry.attach(notifyingUi());

    expect(registry.snapshot().subscribers).toBe(1);
    // The state with two UIs was replaced before it reached the listener after, which hears the one it left.
    expect(later.heard).toEqual([1, 1]);
  });

  it('may stop itself, and is not told again', () => {
    const registry = new Registry();
    const heard: number[] = [];
    const stop = registry.onChange({
      listener: (presence) => {
        heard.push(presence.subscribers);
        stop();
      },
      report: noReport,
    });

    registry.attach(fullUi());
    registry.attach(notifyingUi());

    expect(heard).toEqual([1]);
  });

  it('is stopped when it changes presence every time it is told: reported, and the others caught up', () => {
    const registry = new Registry();
    const reported: unknown[] = [];
    let calls = 0;

    registry.onChange({
      listener: () => {
        calls += 1;
        registry.attach(fullUi());
      },
      report: (error) => void reported.push(error),
    });

    const later = counting(registry);

    registry.attach(fullUi());

    expect(calls).toBe(MAX_PRESENCE_ROUNDS);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toBeInstanceOf(PresenceRoundsExceededError);
    expect(later.reported).toEqual([]);
    expect(later.heard.at(-1)).toBe(registry.snapshot().subscribers);
    expect(neverBackwards(later.heard)).toBe(true);
  });
});
