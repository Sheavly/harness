import {
  MAX_LIVE_FRAMES_PER_SECOND,
  MAX_LIVE_STREAMS,
} from '@sheavly/protocol/live/live.constants';
import { describe, expect, it } from 'vitest';
import {
  framePush,
  liveRefusalOf,
  liveWorld,
  openLiveStream,
} from '../../testing/live-world.fake.js';

const names = (count: number) => Array.from({ length: count }, (_, index) => `cam.view${index}`);

describe('the frame rate of a stream', () => {
  it('passes 30 frames in a second, drops the excess and counts it', async () => {
    const { world, stream } = await openLiveStream();
    const results = Array.from({ length: 50 }, () => stream.push(framePush()));

    expect(results.filter((result) => result === 'sent')).toHaveLength(MAX_LIVE_FRAMES_PER_SECOND);
    expect(results.filter((result) => result === 'dropped')).toHaveLength(20);
    expect(world.frames).toHaveLength(MAX_LIVE_FRAMES_PER_SECOND);
    expect(stream.dropped()).toBe(20);
  });

  it('lets frames pass again once the second has gone by on the injected clock', async () => {
    const { world, stream } = await openLiveStream();

    for (let frame = 0; frame < MAX_LIVE_FRAMES_PER_SECOND; frame += 1) stream.push(framePush());

    expect(stream.push(framePush())).toBe('dropped');
    world.advance(999);
    expect(stream.push(framePush())).toBe('dropped');
    world.advance(1);
    expect(stream.push(framePush())).toBe('sent');
    expect(world.frames.at(-1)?.at).toBe(2_000);
  });

  it('is not changed by a step of the wall clock back by days: the frames still pass, and the 31st is still dropped', async () => {
    const { world, stream } = await openLiveStream();
    const DAY_MS = 24 * 60 * 60 * 1000;

    for (let frame = 0; frame < MAX_LIVE_FRAMES_PER_SECOND; frame += 1) stream.push(framePush());

    world.stepWallClock(-3 * DAY_MS);

    // The second has not passed on the clock that counts, whatever the wall clock says.
    expect(stream.push(framePush())).toBe('dropped');
    world.advance(1000);
    expect(stream.push(framePush())).toBe('sent');
  });

  it('is not changed by a step of the wall clock forward by days: no flood gets through', async () => {
    const { world, stream } = await openLiveStream();

    for (let frame = 0; frame < MAX_LIVE_FRAMES_PER_SECOND; frame += 1) stream.push(framePush());

    world.stepWallClock(3 * 24 * 60 * 60 * 1000);

    expect(stream.push(framePush())).toBe('dropped');
  });

  it('stamps `at` from the wall clock the host holds, never from the extension and never from the rate clock', async () => {
    const { world, stream } = await openLiveStream();

    stream.push(framePush());
    world.stepWallClock(500);
    world.advance(10);
    stream.push(framePush());

    expect(world.frames.map(({ at }) => at)).toEqual([1_000, 1_510]);
  });

  it('belongs to the stream, not to a handle: close and reopen cycles inside a second send 30 in all', async () => {
    const world = await liveWorld({ extensions: [{ name: 'cam', streams: ['cam.a'] }] });
    const results: string[] = [];

    for (let cycle = 0; cycle < 1000; cycle += 1) {
      const stream = world.live('cam').frames('cam.a');

      results.push(stream.push(framePush()));
      stream.close();
    }

    expect(results.filter((result) => result === 'sent')).toHaveLength(MAX_LIVE_FRAMES_PER_SECOND);
    expect(world.frames).toHaveLength(MAX_LIVE_FRAMES_PER_SECOND);
  });

  it('keeps the window across a close, which then ages out after a second', async () => {
    const world = await liveWorld({ extensions: [{ name: 'cam', streams: ['cam.a'] }] });
    const first = world.live('cam').frames('cam.a');

    for (let frame = 0; frame < MAX_LIVE_FRAMES_PER_SECOND; frame += 1) first.push(framePush());

    first.close();

    const again = world.live('cam').frames('cam.a');

    expect(again.push(framePush())).toBe('dropped');
    world.advance(999);
    expect(again.push(framePush())).toBe('dropped');
    world.advance(1);
    expect(again.push(framePush())).toBe('sent');
  });

  it('counts two streams of one extension, and of two, on their own windows', async () => {
    const world = await liveWorld({
      extensions: [
        { name: 'cam', streams: ['cam.a', 'cam.b'] },
        { name: 'map', streams: ['map.a'] },
      ],
    });
    const a = world.live('cam').frames('cam.a');
    const b = world.live('cam').frames('cam.b');
    const other = world.live('map').frames('map.a');

    for (let frame = 0; frame < MAX_LIVE_FRAMES_PER_SECOND; frame += 1) a.push(framePush());

    expect(a.push(framePush())).toBe('dropped');
    expect(b.push(framePush())).toBe('sent');
    expect(other.push(framePush())).toBe('sent');
  });

  it('counts a steady 29 frames per second as within the limit, however long it runs', async () => {
    const { world, stream } = await openLiveStream();

    for (let frame = 0; frame < 300; frame += 1) {
      world.advance(Math.ceil(1000 / MAX_LIVE_FRAMES_PER_SECOND));
      stream.push(framePush());
    }

    expect(stream.dropped()).toBe(0);
  });

  it('counts each stream on its own', async () => {
    const world = await liveWorld({
      extensions: [{ name: 'cam', streams: ['cam.one', 'cam.two'] }],
    });
    const one = world.live('cam').frames('cam.one');
    const two = world.live('cam').frames('cam.two');

    for (let frame = 0; frame < MAX_LIVE_FRAMES_PER_SECOND; frame += 1) one.push(framePush());

    expect(one.push(framePush())).toBe('dropped');
    expect(two.push(framePush())).toBe('sent');
  });

  it('numbers every frame, a dropped one too, so a gap tells the subscriber frames were lost', async () => {
    const { world, stream } = await openLiveStream();

    for (let frame = 0; frame < MAX_LIVE_FRAMES_PER_SECOND + 2; frame += 1) {
      stream.push(framePush());
    }

    world.advance(1000);
    stream.push(framePush());

    expect(world.frames.map(({ seq }) => seq).slice(-2)).toEqual([
      MAX_LIVE_FRAMES_PER_SECOND - 1,
      32,
    ]);
  });

  it('keeps no more than 30 times of the window, however many are dropped', async () => {
    const { world, stream } = await openLiveStream();

    for (let frame = 0; frame < 5000; frame += 1) stream.push(framePush());

    expect(world.frames).toHaveLength(MAX_LIVE_FRAMES_PER_SECOND);
    expect(stream.dropped()).toBe(5000 - MAX_LIVE_FRAMES_PER_SECOND);
  });
});

describe('the open streams of a conversation', () => {
  it('are at most four: the fifth is refused as budget-exceeded', async () => {
    const world = await liveWorld({
      extensions: [{ name: 'cam', streams: names(MAX_LIVE_STREAMS + 1) }],
    });
    const live = world.live('cam');

    for (const name of names(MAX_LIVE_STREAMS)) live.frames(name);

    expect(liveRefusalOf(() => live.frames(`cam.view${MAX_LIVE_STREAMS}`)).failure).toBe(
      'budget-exceeded',
    );
    expect(world.told).not.toContain(`open cam.view${MAX_LIVE_STREAMS}`);
  });

  it('are counted over every extension of the conversation, not for each', async () => {
    const world = await liveWorld({
      extensions: [
        { name: 'cam', streams: ['cam.a', 'cam.b', 'cam.c'] },
        { name: 'map', streams: ['map.a', 'map.b'] },
      ],
    });

    for (const name of ['cam.a', 'cam.b', 'cam.c']) world.live('cam').frames(name);

    world.live('map').frames('map.a');

    expect(liveRefusalOf(() => world.live('map').frames('map.b')).failure).toBe('budget-exceeded');
  });

  it('free a slot when one is closed, which can then be opened again', async () => {
    const world = await liveWorld({
      extensions: [{ name: 'cam', streams: names(MAX_LIVE_STREAMS + 1) }],
    });
    const live = world.live('cam');
    const open = names(MAX_LIVE_STREAMS).map((name) => live.frames(name));

    open[0]?.close();

    expect(() => live.frames(`cam.view${MAX_LIVE_STREAMS}`)).not.toThrow();
    expect(() => live.frames('cam.view0')).toThrow();
  });

  it('are open once at a time: the same name twice is refused as already-open', async () => {
    const world = await liveWorld({ extensions: [{ name: 'cam', streams: ['cam.view'] }] });
    const first = world.live('cam').frames('cam.view');

    expect(liveRefusalOf(() => world.live('cam').frames('cam.view')).failure).toBe('already-open');
    first.close();
    expect(() => world.live('cam').frames('cam.view')).not.toThrow();
  });

  it('keep counting the sequence of a name across a close and an open, so a subscriber never sees it restart', async () => {
    const world = await liveWorld({ extensions: [{ name: 'cam', streams: ['cam.view'] }] });
    const first = world.live('cam').frames('cam.view');

    first.push(framePush());
    first.close();
    world.live('cam').frames('cam.view').push(framePush());

    expect(world.frames.map(({ seq }) => seq)).toEqual([0, 1]);
  });
});
