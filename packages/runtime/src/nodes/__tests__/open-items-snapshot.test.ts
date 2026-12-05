import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_ITEM_TEXT_CHARS } from '@sheavly/protocol/item/item.constants';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import {
  deltaOf,
  messageCompleted,
  messageStarted,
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
import { itemRecordOf } from '../../testing/run-feed.fake.js';
import { conversation, oneChannelConversation } from '../../testing/stored-conversation.fake.js';
import { MAX_OPEN_TOOL_ITEMS, TEXT_DELTA_WINDOW_MS } from '../nodes.constants.js';

useFixedClock();
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the open items of a channel', () => {
  it('are the start of each, with the text of a message so far, window text included, in start order', () => {
    const world = itemWorld();

    publishItems(world, [
      toolStarted(1, 'grep'),
      messageStarted(2),
      deltaOf({ n: 2, offset: 0, text: 'Hello' }),
      toolStarted(3, 'read_file'),
      deltaOf({ n: 2, offset: 5, text: ', world' }),
    ]);

    // `Hello` was told when the next item started; `, world` still waits in its window.
    expect(liveLines(world)).not.toContain('delta #2 @5 ", world"');
    expect(openLines(world)).toEqual([
      'start tool_call #1 grep',
      'start message #2',
      'delta #2 @0 "Hello, world"',
      'start tool_call #3 read_file',
    ]);
  });

  it('are the start alone for a message with no text yet', () => {
    const world = itemWorld();

    publishItem({ world, event: messageStarted(1) });

    expect(openLines(world)).toEqual(['start message #1']);
  });

  it('are a copy: changing what was returned changes nothing', () => {
    const world = itemWorld();

    publishItem({ world, event: toolStarted(1) });
    world.writer.openItems(world.channel).length = 0;

    expect(openLines(world)).toEqual(['start tool_call #1 read_file']);
  });

  it('are empty once every item completed', () => {
    const world = itemWorld();

    publishItems(world, [
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: 'Hi' }),
      toolStarted(2),
      messageCompleted(1, 'Hi'),
      toolCompleted(2),
    ]);

    expect(openLines(world)).toEqual([]);
  });

  it('are dropped, their window told first, when the run’s done is heard', () => {
    const world = itemWorld();

    publishItems(world, [
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: 'cut' }),
      toolStarted(2),
    ]);
    world.sessions.publish({
      sessionId: world.main.id,
      event: agentEventSchema.parse({
        seq: 0,
        type: 'done',
        reason: 'completed',
        messages: [],
        session: world.main,
      }),
    });

    expect(openLines(world)).toEqual([]);
    expect(liveLines(world)).toContain('delta #1 @0 "cut"');
  });

  it('are dropped when the node ends', () => {
    const world = itemWorld();

    publishItems(world, [messageStarted(1), toolStarted(2)]);
    world.sessions.end({ id: world.main.id, state: 'completed' });

    expect(openLines(world)).toEqual([]);
  });

  it('are dropped when the channel fails', async () => {
    const store = new MemoryConversationStore();
    const world = conversation({ store });
    const channel = world.nodeOf(world.main.id);

    await world.writer.flush();
    world.sessions.publishItem({ sessionId: world.main.id, event: toolStarted(1) });
    store.failWith(new Error('read-only disk'));
    world.sessions.report({ id: world.main.id, status: 'x' });
    await world.writer.flush();

    expect(world.writer.openItems(channel)).toEqual([]);

    world.sessions.publishItem({ sessionId: world.main.id, event: toolStarted(2) });

    expect(world.writer.openItems(channel)).toEqual([]);
  });

  it('hold at most one message for an agent: a second start replaces the first', () => {
    const world = itemWorld();

    publishItems(world, [
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: 'old' }),
      messageStarted(2),
      deltaOf({ n: 2, offset: 0, text: 'new' }),
    ]);

    expect(openLines(world)).toEqual(['start message #2', 'delta #2 @0 "new"']);
    expect(liveLines(world)).toEqual(['start message #1', 'delta #1 @0 "old"', 'start message #2']);

    // The replaced message's later text is of an item no longer open.
    publishItem({ world, event: deltaOf({ n: 1, offset: 3, text: 'late' }) });
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);

    expect(liveLines(world)).toHaveLength(4);
  });

  it(`hold at most ${String(MAX_OPEN_TOOL_ITEMS)} tool items: one past it is not sent, held or told when it completes`, () => {
    const world = itemWorld();

    for (let n = 1; n <= MAX_OPEN_TOOL_ITEMS + 6; n += 1) {
      publishItem({ world, event: toolStarted(n) });
    }

    expect(liveLines(world)).toHaveLength(MAX_OPEN_TOOL_ITEMS);
    expect(openLines(world)).toHaveLength(MAX_OPEN_TOOL_ITEMS);
    expect(openLines(world).at(-1)).toBe(
      `start tool_call #${String(MAX_OPEN_TOOL_ITEMS)} read_file`,
    );

    // One that never was open is no trouble when it completes, and a slot freed takes the next.
    publishItem({ world, event: toolCompleted(MAX_OPEN_TOOL_ITEMS + 1) });
    publishItem({ world, event: toolCompleted(1) });
    publishItem({ world, event: toolStarted(100) });

    expect(openLines(world)).toHaveLength(MAX_OPEN_TOOL_ITEMS);
    expect(openLines(world).at(-1)).toBe('start tool_call #100 read_file');
  });

  it('keep what a message held when a delta does not follow its text, and do not throw', () => {
    const world = itemWorld();

    publishItems(world, [
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: 'abc' }),
      deltaOf({ n: 1, offset: 10, text: 'far' }),
      deltaOf({ n: 1, offset: 13, text: 'er' }),
    ]);

    expect(openLines(world)).toEqual(['start message #1', 'delta #1 @0 "abc"']);
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);
    // What was sent is what was heard: the gap is the reader's to fill from the completed item.
    expect(liveLines(world).slice(1)).toEqual(['delta #1 @0 "abc"', 'delta #1 @10 "farer"']);
  });

  it('neither hold nor tell a delta that ends past what a message may hold: no frame is one the contract refuses', () => {
    const world = itemWorld();
    const first = 'x'.repeat(MAX_ITEM_TEXT_CHARS - 10);
    // Not built with `deltaOf`, which parses with the contract's schema and refuses it: this is
    // what a publisher that broke the cap would send.
    const tooLong: ItemEvent = {
      type: 'item_delta',
      itemId: messageStarted(1).itemId,
      offset: MAX_ITEM_TEXT_CHARS - 10,
      text: 'y'.repeat(11),
    };

    publishItems(world, [messageStarted(1), deltaOf({ n: 1, offset: 0, text: first }), tooLong]);
    vi.advanceTimersByTime(TEXT_DELTA_WINDOW_MS);

    const told = world.heard.flatMap((event) => (event.type === 'live' ? [event.event] : []));
    const ends = told.flatMap((event) =>
      event.type === 'item_delta' ? [event.offset + event.text.length] : [],
    );

    expect(ends).toEqual([MAX_ITEM_TEXT_CHARS - 10]);
    expect(world.writer.openItems(world.channel)).toEqual([
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: first }),
    ]);
  });

  it('hold the whole text of a message that is as long as one may be', () => {
    const world = itemWorld();
    const full = 'x'.repeat(MAX_ITEM_TEXT_CHARS);

    publishItems(world, [messageStarted(1), deltaOf({ n: 1, offset: 0, text: full })]);

    expect(world.writer.openItems(world.channel)).toEqual([
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: full }),
    ]);
  });
});

describe('an item that the writer has no channel to send on', () => {
  it('is ignored when its channel is unknown to the writer', () => {
    const world = itemWorld();

    expect(() => {
      world.writer.hear({
        channel: 'no-such-node',
        record: itemRecordOf({ sessionId: world.main.id, item: toolStarted(1) }),
      });
    }).not.toThrow();
    expect(world.writer.openItems('no-such-node')).toEqual([]);
    expect(world.heard).toEqual([]);
  });

  it('is ignored when its node has ended', async () => {
    const world = itemWorld();

    world.sessions.end({ id: world.main.id, state: 'completed' });
    await world.writer.flush();
    world.writer.hear({
      channel: world.channel,
      record: itemRecordOf({ sessionId: world.main.id, item: toolStarted(1) }),
    });

    expect(liveLines(world)).toEqual([]);
    expect(openLines(world)).toEqual([]);
  });

  it('is ignored when the writer gave up on its channel: a sub-agent’s the store refused', async () => {
    const world = oneChannelConversation();
    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: callIdSchema.parse('call_1'),
      title: 'Reader',
    });

    await world.writer.flush();
    world.sessions.publishItem({ sessionId: child.id, event: toolStarted(1) });

    expect(world.writer.openItems(world.nodeOf(child.id))).toEqual([]);
  });
});

describe('a follower that throws on a live event', () => {
  it('does not break the loop’s publish or the other followers, and is still reported', async () => {
    const world = itemWorld();
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => uncaught.push(error);

    process.on('uncaughtException', onUncaught);
    world.writer.follow({
      channel: world.channel,
      listener: (event) => {
        if (event.type === 'live') throw new Error('broken view');
      },
    });

    expect(() => {
      publishItem({ world, event: toolStarted(1) });
    }).not.toThrow();
    expect(liveLines(world)).toEqual(['start tool_call #1 read_file']);
    await Promise.resolve();
    process.off('uncaughtException', onUncaught);
    expect(uncaught).toEqual([new Error('broken view')]);
  });
});
