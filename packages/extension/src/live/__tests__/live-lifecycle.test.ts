import { describe, expect, it } from 'vitest';
import { ExtensionHost } from '../../host/extension-host.service.js';
import { fakeExtension } from '../../testing/extension.fake.js';
import { framePush, liveRefusalOf, liveWorld } from '../../testing/live-world.fake.js';

const signal = new AbortController().signal;

describe('context.live is held to the manifest and the life of its extension', () => {
  it('refuses a stream the manifest does not declare as undeclared, and opens nothing', async () => {
    const world = await liveWorld({ extensions: [{ name: 'cam', streams: ['cam.view'] }] });

    for (const name of ['cam.other', 'other.view', 'cam', '', '../x']) {
      expect(liveRefusalOf(() => world.live('cam').frames(name)).failure).toBe('undeclared');
    }

    expect(liveRefusalOf(() => world.live('cam').frames(5 as unknown as string)).failure).toBe(
      'undeclared',
    );
    expect(world.told).toEqual([]);
  });

  it('refuses an extension that declared no streams, even one that declares views', async () => {
    const world = await liveWorld({ extensions: [{ name: 'cam', streams: [] }] });

    expect(liveRefusalOf(() => world.live('cam').frames('cam.view')).failure).toBe('undeclared');
  });

  it('refuses in the activate call itself, as not-activated', async () => {
    const failures: (string | undefined)[] = [];
    const host = new ExtensionHost({
      extensions: [
        fakeExtension({
          name: 'cam',
          ui: { streams: ['cam.view'] },
          activate: (context) => {
            failures.push(liveRefusalOf(() => context.live.frames('cam.view')).failure);

            return {};
          },
        }),
      ],
      live: {
        sink: { open: () => 0, frame: () => 0, close: () => 0 },
        report: () => 0,
        now: () => 0,
        monotonic: () => 0,
      },
    });

    await host.activate({ signal });

    expect(failures).toEqual(['not-activated']);
  });

  it('refuses without a live option as no-sink', async () => {
    const world = await liveWorld({
      extensions: [{ name: 'cam', streams: ['cam.view'] }],
      none: true,
    });

    expect(liveRefusalOf(() => world.live('cam').frames('cam.view')).failure).toBe('no-sink');
  });

  it('refuses a push on a closed stream, and closing twice tells the sink once', async () => {
    const world = await liveWorld({ extensions: [{ name: 'cam', streams: ['cam.view'] }] });
    const stream = world.live('cam').frames('cam.view');

    stream.close();
    stream.close();

    expect(liveRefusalOf(() => stream.push(framePush())).failure).toBe('closed');
    expect(world.frames).toEqual([]);
    expect(world.told).toEqual(['open cam.view', 'close cam.view']);
  });

  it('closes every open stream when the host stops the extension, and refuses afterwards as deactivated', async () => {
    const world = await liveWorld({
      extensions: [{ name: 'cam', streams: ['cam.one', 'cam.two'] }],
    });
    const live = world.live('cam');
    const one = live.frames('cam.one');

    live.frames('cam.two');
    await world.host.deactivate();

    expect(world.told).toEqual(['open cam.one', 'open cam.two', 'close cam.one', 'close cam.two']);
    expect(liveRefusalOf(() => one.push(framePush())).failure).toBe('deactivated');
    expect(liveRefusalOf(() => live.frames('cam.one')).failure).toBe('deactivated');
  });

  it('frees the slots of an extension that stopped, which another then uses', async () => {
    const world = await liveWorld({
      extensions: [
        { name: 'cam', streams: ['cam.a', 'cam.b', 'cam.c', 'cam.d'] },
        { name: 'map', streams: ['map.a'] },
      ],
    });

    for (const name of ['cam.a', 'cam.b', 'cam.c', 'cam.d']) world.live('cam').frames(name);

    expect(liveRefusalOf(() => world.live('map').frames('map.a')).failure).toBe('budget-exceeded');
    await world.host.deactivate();
    expect(world.told.filter((line) => line.startsWith('close'))).toHaveLength(4);
  });

  it('tags every frame with the extension’s own declared name, whatever the other extension declares', async () => {
    const world = await liveWorld({
      extensions: [
        { name: 'cam', streams: ['cam.view'] },
        { name: 'map', streams: ['map.view'] },
      ],
    });

    world.live('cam').frames('cam.view').push(framePush());
    world.live('map').frames('map.view').push(framePush('image/jpeg'));

    expect(world.frames.map(({ stream }) => stream)).toEqual(['cam.view', 'map.view']);
    expect(liveRefusalOf(() => world.live('cam').frames('map.view')).failure).toBe('undeclared');
  });
});
