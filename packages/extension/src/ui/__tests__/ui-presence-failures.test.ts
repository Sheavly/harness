import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  escapeWatch,
  failWith,
  listenerFailures,
  settled,
} from '../../testing/listener-failures.fake.js';
import { presenceOf } from '../../testing/presence-source.fake.js';
import { presenceWorld } from '../../testing/presence-world.fake.js';
import { refusalOf } from '../../testing/ui-world.fake.js';
import { MAX_PRESENCE_LISTENERS } from '../ui.constants.js';
import type { ExtensionPresenceOption, Presence } from '../ui.types.js';

// A listener of `onPresence` is an extension's code. However it fails, the process must go on, the
// other listeners must hear the change, and the failure must be told to the app's reporter and
// nowhere else: nothing is rethrown. Vitest also fails the run on an unhandled error, so a failure
// that escaped would fail these tests twice, once by the handlers of `escapeWatch` and once by the runner.

const capable = presenceOf({ subscribers: 1, surfaces: ['prompt'] });
const watch = escapeWatch();

afterEach(() => {
  watch.stop();
  vi.restoreAllMocks();
});

/** A presence world whose first listener runs `fail` and whose second one records what it hears. */
async function withFailingListener(params: {
  fail: () => unknown;
  option?: (own: ExtensionPresenceOption) => ExtensionPresenceOption;
}) {
  const world = await presenceWorld(params.option ? { option: params.option } : {});
  const heard: Presence[] = [];

  world.ui.onPresence(() => params.fail());
  world.ui.onPresence((presence) => heard.push(presence));

  return { ...world, heard };
}

describe('a listener of onPresence that fails', () => {
  it.each(listenerFailures())(
    'when it %s: the change completes, the others hear it, the reporter is told, nothing escapes',
    async (_name, fail, expected) => {
      watch.start();

      const { fake, heard } = await withFailingListener({ fail: () => fail() });

      expect(() => fake.set(capable)).not.toThrow();
      await settled();

      expect(heard).toEqual([capable]);
      expect(fake.reported).toHaveLength(1);
      expect(fake.reported[0]).toEqual(expected);
      expect(watch.escaped).toEqual([]);
    },
  );

  it('among three: the other two both hear every change, in order, whichever one fails', async () => {
    const { fake, ui } = await presenceWorld();
    const order: string[] = [];

    ui.onPresence(() => order.push('first'));
    ui.onPresence(() => failWith(new Error('middle')));
    ui.onPresence(() => order.push('third'));

    fake.set(capable);
    fake.set(presenceOf());

    expect(order).toEqual(['first', 'third', 'first', 'third']);
    expect(fake.reported).toHaveLength(2);
  });

  it('is warned about, and nothing more, when the reporter throws too', async () => {
    const warnings: unknown[] = [];

    vi.spyOn(process, 'emitWarning').mockImplementation((warning) => void warnings.push(warning));
    watch.start();

    const { fake, heard, ui } = await withFailingListener({
      fail: () => failWith(new Error('listener')),
      option: (own) => ({ source: own.source, report: () => failWith(new TypeError('reporter')) }),
    });

    ui.onPresence(() => Promise.reject(new Error('rejected')));

    expect(() => fake.set(capable)).not.toThrow();
    await settled();

    expect(heard).toEqual([capable]);
    expect(warnings).toEqual([
      'Reporting a listener failure failed (TypeError).',
      'Reporting a listener failure failed (TypeError).',
    ]);
    expect(watch.escaped).toEqual([]);
  });

  it.each([
    ['an async reporter that rejects', () => Promise.reject(new TypeError('reporter'))],
    ['an async function that throws', async () => failWith(new TypeError('reporter'))],
    [
      'a reporter that returns a thenable whose then throws',
      () => ({
        then: () => {
          throw new TypeError('reporter');
        },
      }),
    ],
  ])('is warned about, and never unhandled, for %s', async (_name, report) => {
    const warnings: unknown[] = [];

    vi.spyOn(process, 'emitWarning').mockImplementation((warning) => void warnings.push(warning));
    watch.start();

    const { fake, heard } = await withFailingListener({
      fail: () => failWith(new Error('listener')),
      option: (own) => ({ source: own.source, report }),
    });

    expect(() => fake.set(capable)).not.toThrow();
    await settled();

    expect(heard).toEqual([capable]);
    expect(warnings).toEqual(['Reporting a listener failure failed (TypeError).']);
    expect(watch.escaped).toEqual([]);
  });
});

describe('the listeners an extension holds', () => {
  it('are at most MAX_PRESENCE_LISTENERS: the next is budget-exceeded, and a stop frees a slot', async () => {
    const { fake, ui } = await presenceWorld();
    const stops = Array.from({ length: MAX_PRESENCE_LISTENERS }, () =>
      ui.onPresence(() => undefined),
    );

    expect(fake.listeners()).toBe(MAX_PRESENCE_LISTENERS);
    expect(refusalOf(() => ui.onPresence(() => undefined)).failure).toBe('budget-exceeded');
    expect(fake.listeners()).toBe(MAX_PRESENCE_LISTENERS);

    stops[0]?.();
    stops[0]?.();

    expect(() => ui.onPresence(() => undefined)).not.toThrow();
    expect(refusalOf(() => ui.onPresence(() => undefined)).failure).toBe('budget-exceeded');
  });

  it('count the same function twice as two, and each hears the change', async () => {
    const { fake, ui } = await presenceWorld();
    const heard: Presence[] = [];
    const listener = (presence: Presence) => heard.push(presence);

    const first = ui.onPresence(listener);

    ui.onPresence(listener);
    fake.set(capable);

    expect(fake.listeners()).toBe(2);
    expect(heard).toHaveLength(2);

    first();
    fake.set(presenceOf());

    expect(heard).toHaveLength(3);
  });
});
