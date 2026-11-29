import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deltaOf,
  messageCompleted,
  messageStarted,
  toolStarted,
} from '@sheavly/runtime/testing/item-events.fake';
import { itemWorld, publishItem, publishItems } from '@sheavly/runtime/testing/item-world.fake';
import { shown } from '../../testing/live-frames.fake.js';
import { open, pausedStart, rest, take } from '../../testing/subscription-world.fake.js';
import { HeldBytes } from '../held-bytes.service.js';
import { bytesOfFrame } from '../subscription-frames.utils.js';
import { MAX_QUEUED_FRAMES } from '../subscriptions.constants.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

type World = ReturnType<typeof itemWorld>;

const endMain = (world: Parameters<typeof publishItems>[0]) => {
  world.sessions.end({ id: world.main.id, state: 'completed' });
};

/** A message with `Hello ` told, and a tool call, then one update stored (`updated s1`), all flushed. */
async function startedWork(world: World) {
  publishItems(world, [
    messageStarted(1),
    deltaOf({ n: 1, offset: 0, text: 'Hello ' }),
    toolStarted(2),
  ]);
  world.sessions.report({ id: world.main.id, status: 'working' });
  await world.writer.flush();
}

/** The frames of a subscription to the main agent's channel from `from`, as the store stands. */
const framesOf = async (params: { world: World; from?: string }) =>
  (
    await open({
      world: params.world,
      channels: [[params.world.channel, params.from ?? 'start']],
    })
  ).frames();

/** The frames of a subscription from the start, once what was told so far is stored. */
async function framesAfterFlush(world: World) {
  await world.writer.flush();

  return framesOf({ world });
}

/** The channel has an update stored (`updated s1`) after `opened`. */
async function storeUpdate(world: Pick<World, 'sessions' | 'main' | 'writer'>) {
  world.sessions.report({ id: world.main.id, status: 'working' });
  await world.writer.flush();
}

describe('the items of a channel, sent as live frames', () => {
  it('reach a subscriber after its history, coalesced, in the order they happened', async () => {
    const world = itemWorld();
    const frames = await framesAfterFlush(world);

    expect(shown(await take(frames, 1))).toEqual(['opened s0']);

    publishItems(world, [
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: 'Hel' }),
      deltaOf({ n: 1, offset: 3, text: 'lo' }),
      toolStarted(2),
      messageCompleted(1, 'Hello'),
    ]);
    endMain(world);

    // The completed message is the stored entry's (`item s1`), not a live frame; the open tool,
    // which never completed, leaves no entry and ends with its node.
    expect(shown(await rest(frames))).toEqual([
      'live start message #1',
      'live delta #1 @0 "Hello"',
      'live start tool_call #2 read_file',
      'item s1',
      'closed s2',
      'end:completed s2',
    ]);
  });

  it('are not sent when the writer has no item source, as in production', async () => {
    const world = itemWorld({ items: false });
    const frames = await framesAfterFlush(world);

    publishItems(world, [messageStarted(1), deltaOf({ n: 1, offset: 0, text: 'Hi' })]);
    await world.writer.flush();
    endMain(world);

    expect(shown(await rest(frames))).toEqual(['opened s0', 'closed s1', 'end:completed s1']);
  });

  it('are not told to a channel that closed: its history ends in closed, with no snapshot', async () => {
    const world = itemWorld();

    publishItems(world, [messageStarted(1), toolStarted(2)]);
    endMain(world);

    expect(shown(await rest(await framesAfterFlush(world)))).toEqual([
      'opened s0',
      'closed s1',
      'end:completed s1',
    ]);
  });

  it('end the channel as failed when an item event is not one a live frame can hold', async () => {
    const world = itemWorld();
    const frames = await framesAfterFlush(world);

    publishItem({ world, event: messageStarted(1) });
    // A tool header the loop would have cut: the writer tells it as it comes, the contract refuses
    // the frame, and the channel ends.
    publishItem({
      world,
      event: {
        type: 'item_started',
        itemId: messageStarted(2).itemId,
        kind: 'tool_call',
        name: 'read_file',
        description: 'd'.repeat(400),
        turn: 0,
      },
    });
    await world.writer.flush();

    expect(shown(await rest(frames))).toEqual([
      'opened s0',
      'live start message #1',
      'end:failed s0',
    ]);
  });
});

describe('the items in progress, told when a subscription starts', () => {
  it.each([
    ['start', ['opened s0', 'updated s1']],
    ['s0', ['updated s1']],
    ['now', ['head s1']],
    ['s1', []],
  ])(
    'are a start and one delta from 0 with all the text so far, after the history from %s',
    async (from, history) => {
      const world = itemWorld();

      await startedWork(world);
      // Waiting in the writer's window, not told live yet: the snapshot still holds it.
      publishItem({ world, event: deltaOf({ n: 1, offset: 6, text: 'wor' }) });

      const frames = await framesOf({ world, from });

      publishItem({ world, event: deltaOf({ n: 1, offset: 9, text: 'ld' }) });
      endMain(world);

      expect(shown(await rest(frames))).toEqual([
        ...history,
        'live start message #1',
        'live delta #1 @0 "Hello wor"',
        'live start tool_call #2 read_file',
        // The window went on after the snapshot: its first offset, so the reader drops what it has.
        'live delta #1 @6 "world"',
        'closed s2',
        'end:completed s2',
      ]);
    },
  );

  it('are the start alone for a message with no text yet', async () => {
    const world = itemWorld();

    publishItem({ world, event: messageStarted(1) });

    expect(shown(await take(await framesAfterFlush(world), 2))).toEqual([
      'opened s0',
      'live start message #1',
    ]);
  });

  it('cover what was told while the history was read, which is dropped, and come before what was stored', async () => {
    const { store, world, opening } = await pausedStart('before', true);

    publishItems(world, [messageStarted(1), deltaOf({ n: 1, offset: 0, text: 'Hi' })]);
    // Stored while the read waits: told after the snapshot, not before.
    await storeUpdate(world);
    publishItem({ world, event: deltaOf({ n: 1, offset: 2, text: 'ya' }) });
    store.release();

    const frames = (await opening).frames();

    publishItem({ world, event: deltaOf({ n: 1, offset: 4, text: '!' }) });
    endMain(world);

    expect(shown(await rest(frames))).toEqual([
      'opened s0',
      'live start message #1',
      'live delta #1 @0 "Hiya"',
      'updated s1',
      'live delta #1 @2 "ya!"',
      'closed s2',
      'end:completed s2',
    ]);
  });

  it('cut the channel off, at its history, when the consumer has no room for them', async () => {
    const world = itemWorld();
    const history = await take(await framesAfterFlush(world), 1);
    const opened = history.reduce((sum, frame) => sum + bytesOfFrame(frame), 0);

    publishItem({ world, event: messageStarted(1) });

    // Room for the history and not for the start of the message after it.
    const tight = await open({
      world,
      channels: [[world.channel, 'start']],
      pool: new HeldBytes(opened + 10),
    });

    expect(shown(await rest(tight.frames()))).toEqual(['opened s0', 'end:cut_off s0']);
  });
});

describe('a consumer that does not keep up with the live frames', () => {
  /** More deltas, each told as its own frame (none follows the one before), than a channel may queue. */
  function flood(world: World) {
    publishItem({ world, event: messageStarted(1) });

    for (let index = 0; index < MAX_QUEUED_FRAMES + 100; index += 1) {
      publishItem({ world, event: deltaOf({ n: 1, offset: 2 * index, text: 'x' }) });
    }
  }

  it('is cut off, and the end frame names the newest frame with a cursor, which a live frame is not', async () => {
    const world = itemWorld();

    await storeUpdate(world);

    const frames = await framesOf({ world });

    flood(world);

    expect(shown(await rest(frames))).toEqual(['opened s0', 'updated s1', 'end:cut_off s1']);
  });

  it('resumes after what it was given, when it had read the history before the flood', async () => {
    const world = itemWorld();

    await storeUpdate(world);

    const frames = await framesOf({ world });

    expect(shown(await take(frames, 2))).toEqual(['opened s0', 'updated s1']);

    flood(world);

    expect(shown(await rest(frames))).toEqual(['end:cut_off s1']);
  });
});
