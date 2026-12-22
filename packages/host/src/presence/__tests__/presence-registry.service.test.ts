import { describe, expect, it } from 'vitest';
import { fullUi, heardFrom, noReport, notifyingUi } from '../../testing/presence-world.fake.js';
import { PresenceRegistry } from '../presence-registry.service.js';

const full = {
  subscribers: 1,
  surfaces: ['panel', 'prompt'],
  components: ['media'],
  sources: ['frames'],
};
const none = { subscribers: 0, surfaces: [], components: [], sources: [] };

describe('the presence of a conversation', () => {
  it('is nobody, with empty sets, before anything is attached', () => {
    const registry = new PresenceRegistry();

    expect(registry.snapshot()).toEqual({
      subscribers: 0,
      surfaces: new Set(),
      components: new Set(),
      sources: new Set(),
    });
  });

  it('counts each UI and joins what they draw, and gives back what a UI that leaves drew alone', () => {
    const registry = new PresenceRegistry();
    const { heard } = heardFrom(registry);
    const detachFull = registry.attach(fullUi());
    const detachNotifying = registry.attach(notifyingUi());

    expect(registry.snapshot().subscribers).toBe(2);
    expect([...registry.snapshot().surfaces].sort()).toEqual(['notification', 'panel', 'prompt']);

    detachFull();

    expect(heard.at(-1)).toEqual({
      subscribers: 1,
      surfaces: ['notification'],
      components: ['chart'],
      sources: ['node-entries'],
    });

    detachNotifying();

    expect(heard.at(-1)).toEqual(none);
    expect(heard).toHaveLength(4);
  });

  it('counts a UI that said nothing as transcript-only: a subscriber that adds to no set', () => {
    const registry = new PresenceRegistry();
    const { heard } = heardFrom(registry);

    registry.attach(undefined);

    expect(heard).toEqual([{ ...none, subscribers: 1 }]);
  });

  it('keeps what two UIs both draw while one of them is still attached', () => {
    const registry = new PresenceRegistry();
    const first = registry.attach(fullUi());

    registry.attach(fullUi());
    first();

    expect(registry.snapshot().subscribers).toBe(1);
    expect([...registry.snapshot().components]).toEqual(['media']);
  });

  it('is told only when it changes: a second detach of the same UI changes nothing', () => {
    const registry = new PresenceRegistry();
    const { heard } = heardFrom(registry);
    const detach = registry.attach(fullUi());

    registry.attach(fullUi());
    detach();
    detach();

    expect(heard.map(({ subscribers }) => subscribers)).toEqual([1, 2, 1]);
  });

  it('does not tell a listener the current presence when it is added, and tells none after its stop', () => {
    const registry = new PresenceRegistry();

    registry.attach(fullUi());

    const { heard, stop } = heardFrom(registry);

    expect(heard).toEqual([]);

    stop();
    stop();
    registry.attach(fullUi());

    expect(heard).toEqual([]);
  });

  it('gives a snapshot and each listener a copy: what a reader does to it never reaches the registry', () => {
    const registry = new PresenceRegistry();
    const seen: Set<string>[] = [];
    const stop = registry.onChange({
      listener: (presence) => seen.push(presence.surfaces as Set<string>),
      report: noReport,
    });

    registry.attach(fullUi());
    seen[0]?.add('status');
    (registry.snapshot().surfaces as Set<string>).add('status');

    expect(registry.snapshot()).toEqual({
      subscribers: 1,
      surfaces: new Set(['panel', 'prompt']),
      components: new Set(['media']),
      sources: new Set(['frames']),
    });
    stop();
  });

  it('is never broken by a listener that throws: the others hear the change and the error is reported', () => {
    const registry = new PresenceRegistry();
    const boom = new Error('broken listener');
    const reported: unknown[] = [];

    registry.onChange({
      listener: () => {
        throw boom;
      },
      report: (error) => void reported.push(error),
    });

    const { heard } = heardFrom(registry);

    expect(() => registry.attach(fullUi())).not.toThrow();
    expect(reported).toEqual([boom]);
    expect(heard).toEqual([full]);
    expect(registry.snapshot().subscribers).toBe(1);
  });

  it('does not tell a listener that another one stopped while the change was being told', () => {
    const registry = new PresenceRegistry();
    const heardSecond: number[] = [];
    let stopSecond: () => void = () => undefined;

    registry.onChange({ listener: () => stopSecond(), report: noReport });
    stopSecond = registry.onChange({
      listener: (presence) => heardSecond.push(presence.subscribers),
      report: noReport,
    });
    registry.attach(fullUi());

    expect(heardSecond).toEqual([]);
  });
});
