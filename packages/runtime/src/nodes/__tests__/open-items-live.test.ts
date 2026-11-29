import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import {
  deltaOf,
  messageCompleted,
  messageStarted,
  reasoningCompleted,
  reasoningStarted,
  toolCompleted,
  toolStarted,
} from '../../testing/item-events.fake.js';
import {
  itemWorld,
  liveLines,
  openLines,
  publishItem,
  publishItems,
} from '../../testing/item-world.fake.js';
import { TEXT_DELTA_WINDOW_MS } from '../nodes.constants.js';

useFixedClock();
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the items an agent’s channel sends live', () => {
  it('are a message when it starts and a tool call when it starts, in the order they started', () => {
    const world = itemWorld();

    publishItems(world, [messageStarted(1), toolStarted(2, 'read_file'), toolStarted(3, 'grep')]);

    expect(liveLines(world)).toEqual([
      'start message #1',
      'start tool_call #2 read_file',
      'start tool_call #3 grep',
    ]);
  });

  it('are told to the followers of the channel as live events, and to no one else', () => {
    const world = itemWorld();
    const reader = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: callIdSchema.parse('call_1'),
      title: 'Reader',
    });

    publishItem({ world, event: toolStarted(1) });
    publishItem({ world, session: reader.id, event: toolStarted(2) });

    expect(world.heard).toEqual([{ type: 'live', event: toolStarted(1) }]);
    expect(world.writer.openItems(world.nodeOf(reader.id))).toEqual([toolStarted(2)]);
  });

  it('leave out reasoning, which is born whole: neither its start nor its end is told or held', () => {
    const world = itemWorld();

    publishItems(world, [reasoningStarted(1), reasoningCompleted(1)]);

    expect(liveLines(world)).toEqual([]);
    expect(openLines(world)).toEqual([]);
  });

  it('do not send a completed item, which is the stored entry, and close the item', () => {
    const world = itemWorld();

    publishItems(world, [messageStarted(1), toolStarted(2), toolCompleted(2)]);

    expect(liveLines(world)).toEqual(['start message #1', 'start tool_call #2 read_file']);
    expect(openLines(world)).toEqual(['start message #1']);

    publishItem({ world, event: messageCompleted(1, '') });

    expect(liveLines(world)).toHaveLength(2);
    expect(openLines(world)).toEqual([]);
  });

  it('are nothing at all without an item source: no live event, and no open item', () => {
    const world = itemWorld({ items: false });

    publishItems(world, [
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: 'Hi' }),
      toolStarted(2),
    ]);
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);

    expect(liveLines(world)).toEqual([]);
    expect(world.writer.openItems(world.channel)).toEqual([]);
  });
});

describe('the deltas of a message', () => {
  const started = (world: ReturnType<typeof itemWorld>) =>
    publishItem({ world, event: messageStarted(1) });
  const text = (params: { world: ReturnType<typeof itemWorld>; offset: number; text: string }) =>
    publishItem({
      world: params.world,
      event: deltaOf({ n: 1, offset: params.offset, text: params.text }),
    });

  it('merge within the window into one: the first offset, the texts joined, told when it ends', () => {
    const world = itemWorld();

    started(world);
    text({ world, offset: 0, text: 'Hel' });
    text({ world, offset: 3, text: 'lo, ' });
    text({ world, offset: 7, text: 'world' });
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS - 1);

    expect(liveLines(world)).toEqual(['start message #1']);

    vi.advanceTimersByTime(1);

    expect(liveLines(world)).toEqual(['start message #1', 'delta #1 @0 "Hello, world"']);
  });

  it('start another window after one ended, at the offset where the text goes on', () => {
    const world = itemWorld();

    started(world);
    text({ world, offset: 0, text: 'a' });
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);
    text({ world, offset: 1, text: 'b' });
    text({ world, offset: 2, text: 'c' });
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);

    expect(liveLines(world).slice(1)).toEqual(['delta #1 @0 "a"', 'delta #1 @1 "bc"']);
  });

  it('do not merge with one that does not follow them: the window is told and another starts', () => {
    const world = itemWorld();

    started(world);
    text({ world, offset: 0, text: 'ab' });
    text({ world, offset: 5, text: 'xy' });

    // The first window was told when the one that does not follow it came; the second still waits.
    expect(liveLines(world).slice(1)).toEqual(['delta #1 @0 "ab"']);

    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);

    expect(liveLines(world).slice(1)).toEqual(['delta #1 @0 "ab"', 'delta #1 @5 "xy"']);
  });

  it('are told before the item completes, which is not told', () => {
    const world = itemWorld();

    started(world);
    text({ world, offset: 0, text: 'Done' });
    publishItem({ world, event: messageCompleted(1, 'Done') });

    expect(liveLines(world)).toEqual(['start message #1', 'delta #1 @0 "Done"']);
    // The window was ended by that: no second telling when its time comes.
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);
    expect(liveLines(world)).toHaveLength(2);
  });

  it('are told before another item starts', () => {
    const world = itemWorld();

    started(world);
    text({ world, offset: 0, text: 'Let me look.' });
    publishItem({ world, event: toolStarted(2) });

    expect(liveLines(world)).toEqual([
      'start message #1',
      'delta #1 @0 "Let me look."',
      'start tool_call #2 read_file',
    ]);
  });

  it('are told when the writer is flushed, without waiting for the window', async () => {
    const world = itemWorld();

    started(world);
    text({ world, offset: 0, text: 'almost' });
    await world.writer.flush();

    expect(liveLines(world)).toEqual(['start message #1', 'delta #1 @0 "almost"']);
  });

  it('ignore an empty delta, and one of an item that is not open', () => {
    const world = itemWorld();

    started(world);
    text({ world, offset: 0, text: '' });
    publishItem({ world, event: deltaOf({ n: 9, offset: 0, text: 'stray' }) });
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);

    expect(liveLines(world)).toEqual(['start message #1']);
  });
});

describe('the text waiting in a window, and what else comes on the channel', () => {
  const FIRST = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');

  type World = ReturnType<typeof itemWorld>;

  const turnEnd = (world: World) => {
    world.sessions.publish({
      sessionId: world.main.id,
      event: agentEventSchema.parse({ seq: 0, type: 'turn_end', turn: 0, stopReason: 'end_turn' }),
    });
  };

  it.each([
    ['a loop event of the channel', turnEnd],
    [
      'the start of a run',
      (world: World) =>
        world.writer.noteRunStarted({ node: world.channel, cause: 'prompt', messageId: FIRST }),
    ],
    [
      'an update of the node',
      (world: World) => world.sessions.report({ id: world.main.id, status: 'x' }),
    ],
    [
      'the end of the node',
      (world: World) => world.sessions.end({ id: world.main.id, state: 'completed' }),
    ],
  ])('is told before %s, which follows it', (_name, trigger) => {
    const world = itemWorld();

    publishItems(world, [messageStarted(1), deltaOf({ n: 1, offset: 0, text: 'so far' })]);
    trigger(world);

    // Heard at once, with nothing awaited: it came before the entry that follows it.
    expect(liveLines(world)).toEqual(['start message #1', 'delta #1 @0 "so far"']);
  });

  it('is told before the stored entry of the event that follows it, which comes once the store has it', async () => {
    const world = itemWorld();

    publishItems(world, [messageStarted(1), deltaOf({ n: 1, offset: 0, text: 'so far' })]);
    turnEnd(world);
    await world.writer.flush();

    const told = world.heard.map((event) => event.type);

    expect(told.indexOf('live')).toBeLessThan(told.lastIndexOf('stored'));
    expect(told.filter((type) => type === 'live')).toHaveLength(2);
  });
});
