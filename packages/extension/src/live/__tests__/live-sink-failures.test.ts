import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  escapeWatch,
  failWith,
  listenerFailures,
  settled,
} from '../../testing/listener-failures.fake.js';
import { framePush, liveWorld } from '../../testing/live-world.fake.js';

// The sink is the app's code behind an extension's own call. However it fails, the extension's
// call must not throw, the process must go on, and the failure goes to the reporter alone.

const watch = escapeWatch();

afterEach(() => {
  watch.stop();
  vi.restoreAllMocks();
});

describe('a sink that fails', () => {
  it.each(listenerFailures())(
    'when frame %s: push returns, the reporter is told, nothing escapes',
    async (_name, fail, expected) => {
      watch.start();

      const world = await liveWorld({
        extensions: [{ name: 'cam', streams: ['cam.view'] }],
        sink: { frame: () => fail() },
      });
      const stream = world.live('cam').frames('cam.view');

      expect(stream.push(framePush())).toBe('sent');
      await settled();

      expect(world.reported).toEqual([expected]);
      expect(watch.escaped).toEqual([]);
    },
  );

  it('does not keep an extension from opening, closing or being stopped when open and close fail', async () => {
    watch.start();

    const world = await liveWorld({
      extensions: [{ name: 'cam', streams: ['cam.one', 'cam.two'] }],
      sink: {
        open: () => {
          throw new Error('open');
        },
        close: (): unknown => Promise.reject(new Error('close')),
      },
    });

    const one = world.live('cam').frames('cam.one');

    world.live('cam').frames('cam.two');

    expect(() => one.close()).not.toThrow();
    await expect(world.host.deactivate()).resolves.toBeDefined();
    await settled();

    expect(world.reported).toHaveLength(4);
    expect(watch.escaped).toEqual([]);
  });

  it('is warned about, and nothing more, when the reporter throws too', async () => {
    const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const world = await liveWorld({
      extensions: [{ name: 'cam', streams: ['cam.view'] }],
      sink: { frame: () => failWith(new Error('sink')) },
      report: () => failWith(new Error('reporter')),
    });
    const stream = world.live('cam').frames('cam.view');

    watch.start();

    expect(stream.push(framePush())).toBe('sent');
    await settled();

    expect(warned).toHaveBeenCalledTimes(1);
    expect(watch.escaped).toEqual([]);
  });

  it('still counts a frame as sent for the rate, so a failing sink cannot make an extension spin', async () => {
    const world = await liveWorld({
      extensions: [{ name: 'cam', streams: ['cam.view'] }],
      sink: {
        frame: () => {
          throw new Error('sink');
        },
      },
    });
    const stream = world.live('cam').frames('cam.view');
    const results = Array.from({ length: 31 }, () => stream.push(framePush()));

    expect(results.at(-1)).toBe('dropped');
  });
});
