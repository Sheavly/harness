import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deltaOf,
  itemIdOf,
  messageCompleted,
  messageStarted,
} from '@sheavly/runtime/testing/item-events.fake';
import { itemWorld, publishItem } from '@sheavly/runtime/testing/item-world.fake';
import { ItemReader, shown } from '../../testing/live-frames.fake.js';
import { open, rest, take } from '../../testing/subscription-world.fake.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const MESSAGE = 1;
const FULL = 'Hello world, again';

type World = ReturnType<typeof itemWorld>;

/** Tells the text `pieces`, one delta each (an empty one is no delta), from the offset `from`, as the loop does. */
function say(params: { world: World; pieces: readonly string[]; from?: number }) {
  let offset = params.from ?? 0;

  for (const text of params.pieces.filter((piece) => piece !== '')) {
    publishItem({ world: params.world, event: deltaOf({ n: MESSAGE, offset, text }) });
    offset += text.length;
  }
}

/** The message completes with its whole text and the node ends: what is left of the frames. */
function finish(world: World) {
  publishItem({ world, event: messageCompleted(MESSAGE, FULL) });
  world.sessions.end({ id: world.main.id, state: 'completed' });
}

const subscribeFrom = async (params: { world: World; from: string }) =>
  (await open({ world: params.world, channels: [[params.world.channel, params.from]] })).frames();

describe('a reader that draws the text of a message from live frames, by the offset rule', () => {
  it('holds the whole text when it subscribed before the message started', async () => {
    const world = itemWorld();
    const reader = new ItemReader();

    await world.writer.flush();

    const frames = await subscribeFrom({ world, from: 'start' });

    publishItem({ world, event: messageStarted(MESSAGE) });
    say({ world, pieces: ['Hello '] });
    await world.writer.flush();
    say({ world, pieces: ['world', ', again'], from: 'Hello '.length });
    finish(world);
    reader.feed(await rest(frames));

    expect(reader.textOf(itemIdOf(MESSAGE))).toBe(FULL);
  });

  it.each([
    ['all of it still in the writer’s window', '', 'Hello '],
    ['part told and part in the window', 'Hel', 'lo '],
    ['all of it told', 'Hello ', ''],
  ])(
    'holds the whole text when it subscribed mid-message, with %s',
    async (_name, told, pending) => {
      const world = itemWorld();
      const reader = new ItemReader();

      publishItem({ world, event: messageStarted(MESSAGE) });
      say({ world, pieces: [told] });
      await world.writer.flush();
      say({ world, pieces: [pending], from: told.length });

      const frames = await subscribeFrom({ world, from: 'start' });

      say({ world, pieces: ['world', ', again'], from: 'Hello '.length });
      finish(world);

      const heard = await rest(frames);

      // What it was told once it joined is the message so far, in one delta from 0.
      expect(shown(heard).slice(2, 4)).toEqual([
        'live start message #1',
        'live delta #1 @0 "Hello "',
      ]);

      reader.feed(heard);

      expect(reader.textOf(itemIdOf(MESSAGE))).toBe(FULL);
    },
  );

  it('holds the whole text when it resumes mid-message: what it had is told again, and drawn once', async () => {
    const world = itemWorld();
    const reader = new ItemReader();

    await world.writer.flush();

    const first = await open({ world, channels: [[world.channel, 'start']] });
    const firstFrames = first.frames();

    publishItem({ world, event: messageStarted(MESSAGE) });
    say({ world, pieces: ['Hello '] });
    await world.writer.flush();
    // `opened`, the marker, the message's start and its first delta.
    reader.feed(await take(firstFrames, 4));

    // The connection is lost; more is said while it is away, some of it still in the window.
    first.close();
    say({ world, pieces: ['wor'], from: 'Hello '.length });

    expect(reader.textOf(itemIdOf(MESSAGE))).toBe('Hello ');

    const frames = await subscribeFrom({ world, from: 's0' });

    // Nothing is stored after `s0`, so the marker has no cursor; the message so far follows it.
    const snapshot = await take(frames, 3);

    expect(shown(snapshot)).toEqual([
      'replayed -',
      'live start message #1',
      'live delta #1 @0 "Hello wor"',
    ]);

    reader.feed(snapshot);

    expect(reader.textOf(itemIdOf(MESSAGE))).toBe('Hello wor');

    // The window it was told part of goes on: `wor` and `ld` are one delta from offset 6.
    say({ world, pieces: ['ld', ', again'], from: 'Hello wor'.length });
    finish(world);

    const rejoined = await rest(frames);

    expect(shown(rejoined)).toContain('live delta #1 @6 "world, again"');

    reader.feed(rejoined);

    expect(reader.textOf(itemIdOf(MESSAGE))).toBe(FULL);
  });

  it('is told nothing of a message that completed, and draws none: its stored entry is what tells it', async () => {
    const world = itemWorld();
    const reader = new ItemReader();

    publishItem({ world, event: messageStarted(MESSAGE) });
    say({ world, pieces: ['Hello ', 'world', ', again'] });
    publishItem({ world, event: messageCompleted(MESSAGE, FULL) });
    await world.writer.flush();

    const frames = await subscribeFrom({ world, from: 'start' });

    world.sessions.end({ id: world.main.id, state: 'completed' });

    const heard = await rest(frames);

    reader.feed(heard);

    // The message is its stored entry (`item s1`); no live frame tells of it, so the reader has none.
    expect(shown(heard)).toEqual([
      'opened s0',
      'item s1',
      'replayed s1',
      'closed s2',
      'end:completed s2',
    ]);
    expect(reader.textOf(itemIdOf(MESSAGE))).toBeUndefined();
  });
});
