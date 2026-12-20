import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Presence } from '@sheavly/extension/ui/ui.types';
import {
  escapeWatch,
  failWith,
  listenerFailures,
  settled,
} from '@sheavly/extension/testing/listener-failures.fake';
import { fullUi, noReport } from '../../testing/presence-world.fake.js';
import { PresenceRegistry } from '../presence-registry.service.js';

// A listener of the registry is the app's code. However it fails, the process must go on, the
// other listeners must hear the change, the attach or detach must complete with the state kept,
// and the failure goes to the reporter given with the listener: nothing is rethrown. Vitest also
// fails the run on an unhandled error, so a failure that escaped would fail these tests twice.

const watch = escapeWatch();

afterEach(() => {
  watch.stop();
  vi.restoreAllMocks();
});

describe('a listener of the presence registry that fails', () => {
  it.each(listenerFailures())(
    'when it %s: the attach completes, the others hear it, the reporter is told, nothing escapes',
    async (_name, fail, expected) => {
      watch.start();

      const registry = new PresenceRegistry();
      const reported: unknown[] = [];
      const heard: Presence[] = [];

      registry.onChange({ listener: () => fail(), report: (error) => void reported.push(error) });
      registry.onChange({ listener: (presence) => heard.push(presence), report: noReport });

      let detach: () => void = noReport;

      expect(() => {
        detach = registry.attach(fullUi());
      }).not.toThrow();
      await settled();

      expect(heard).toHaveLength(1);
      expect(registry.snapshot().subscribers).toBe(1);
      expect(reported).toHaveLength(1);
      expect(reported[0]).toEqual(expected);
      expect(watch.escaped).toEqual([]);

      detach();

      expect(registry.snapshot().subscribers).toBe(0);
      expect(heard).toHaveLength(2);
    },
  );

  it('is warned about, and nothing more, when its reporter throws too', async () => {
    const warnings: unknown[] = [];

    vi.spyOn(process, 'emitWarning').mockImplementation((warning) => void warnings.push(warning));
    watch.start();

    const registry = new PresenceRegistry();
    const heard: Presence[] = [];
    const report = () => failWith(new TypeError('reporter'));

    registry.onChange({ listener: () => failWith(new Error('listener')), report });
    registry.onChange({ listener: () => Promise.reject(new Error('rejected')), report });
    registry.onChange({ listener: (presence) => heard.push(presence), report: noReport });

    expect(() => registry.attach(fullUi())).not.toThrow();
    await settled();

    expect(heard).toHaveLength(1);
    expect(warnings).toEqual([
      'Reporting a listener failure failed (TypeError).',
      'Reporting a listener failure failed (TypeError).',
    ]);
    expect(watch.escaped).toEqual([]);
  });

  it('among three: the other two both hear every change, in order, whichever one fails', () => {
    const registry = new PresenceRegistry();
    const order: string[] = [];

    registry.onChange({ listener: () => order.push('first'), report: noReport });
    registry.onChange({ listener: () => failWith(new Error('middle')), report: noReport });
    registry.onChange({ listener: () => order.push('third'), report: noReport });

    const detach = registry.attach(fullUi());

    detach();

    expect(order).toEqual(['first', 'third', 'first', 'third']);
  });
});
