import { MAX_ITEM_TEXT_CHARS } from '@sheavly/protocol/item/item.constants';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { describe, expect, it } from 'vitest';
import {
  agentLog,
  ev,
  itemsOf,
  lines,
  runTransform,
  turnEnd,
} from '../../testing/channel-log.fake.js';
import { loopBody } from '../../testing/loop-events.fake.js';

const first = messageIdSchema.parse('11111111-1111-4111-8111-111111111111');
const second = messageIdSchema.parse('22222222-2222-4222-8222-222222222222');

const transform = async (parts: Parameters<typeof agentLog>[0]) =>
  runTransform({ entries: agentLog(parts) });

describe('text deltas become message items', () => {
  it('merges adjacent deltas of one message into one item, where its run ended', async () => {
    const { entries } = await transform([
      ev(loopBody.text('Hel')),
      ev(loopBody.text('lo '), { lastSeq: 3 }),
      ev(loopBody.text('there')),
      ev(loopBody.usage()),
    ]);

    expect(lines(entries)).toEqual(['opened', 'message Hello there', 'event usage']);
    expect(itemsOf(entries)).toMatchObject([
      { kind: 'message', text: 'Hello there', reason: 'completed' },
    ]);
  });

  it('ends the item at the end of the channel when the log ends in text', async () => {
    const { entries } = await transform([ev(loopBody.text('a')), ev(loopBody.text('b'))]);

    expect(lines(entries)).toEqual(['opened', 'message ab']);
  });

  it('does not merge deltas another entry interrupts', async () => {
    const { entries } = await transform([
      ev(loopBody.text('one')),
      ev(loopBody.reasoningActivity()),
      ev(loopBody.text('two')),
    ]);

    expect(lines(entries)).toEqual([
      'opened',
      'message one',
      'event reasoning_activity',
      'message two',
    ]);
  });

  it('does not merge deltas of two messages and keeps each messageId', async () => {
    const { entries } = await transform([
      ev(loopBody.text('a'), { messageId: first }),
      ev(loopBody.text('b'), { messageId: first }),
      ev(loopBody.text('c'), { messageId: second }),
    ]);

    expect(entries.slice(1).map((entry) => entry.messageId)).toEqual([first, second]);
    expect(itemsOf(entries).map((item) => item.kind === 'message' && item.text)).toEqual([
      'ab',
      'c',
    ]);
  });

  it('splits a long run into items of at most 8,192 code units', async () => {
    const { entries } = await transform([
      ev(loopBody.text('x'.repeat(5_000))),
      ev(loopBody.text('y'.repeat(5_000))),
      ev(loopBody.text('z'.repeat(7_000))),
    ]);
    const texts = itemsOf(entries).flatMap((item) => (item.kind === 'message' ? [item.text] : []));

    expect(texts.map((text) => text.length)).toEqual([
      MAX_ITEM_TEXT_CHARS,
      MAX_ITEM_TEXT_CHARS,
      616,
    ]);
    expect(texts.join('')).toBe(`${'x'.repeat(5_000)}${'y'.repeat(5_000)}${'z'.repeat(7_000)}`);
  });

  it('never cuts a surrogate pair at the split', async () => {
    const pair = '\u{1F600}';
    const text = `${'a'.repeat(MAX_ITEM_TEXT_CHARS - 1)}${pair}tail`;
    const { entries } = await transform([ev(loopBody.text(text))]);
    const texts = itemsOf(entries).flatMap((item) => (item.kind === 'message' ? [item.text] : []));

    expect(texts).toEqual(['a'.repeat(MAX_ITEM_TEXT_CHARS - 1), `${pair}tail`]);
  });

  it('joins a pair split between two entries before cutting', async () => {
    const pair = '\u{1F600}';
    const { entries } = await transform([
      ev(loopBody.text(pair.slice(0, 1))),
      ev(loopBody.text(pair.slice(1))),
    ]);

    expect(itemsOf(entries)).toMatchObject([{ kind: 'message', text: pair }]);
  });

  it('makes a lone surrogate well formed, as the loop does', async () => {
    const { entries } = await transform([ev(loopBody.text('a\ud83d'))]);

    expect(itemsOf(entries)).toMatchObject([{ kind: 'message', text: 'a\ufffd' }]);
  });

  it('makes no item of an empty run', async () => {
    const { entries } = await transform([ev(loopBody.text('')), ev(turnEnd(1))]);

    expect(lines(entries)).toEqual(['opened', 'event turn_end']);
  });

  it('counts a text event that is not what the loop sends and goes on', async () => {
    const { entries, result } = await transform([
      ev({ type: 'text_delta', text: 7 }),
      ev(turnEnd(1)),
    ]);

    expect(lines(entries)).toEqual(['opened', 'event turn_end']);
    expect(result.dropped.invalid_event).toBe(1);
  });
});

describe('reasoning becomes a reasoning item', () => {
  it('keeps the state and ends the message before it', async () => {
    const { entries } = await transform([
      ev(loopBody.text('thinking aloud')),
      ev(loopBody.reasoning({ opaque: 1 })),
      ev(loopBody.reasoningActivity()),
    ]);

    expect(lines(entries)).toEqual([
      'opened',
      'message thinking alo',
      'reasoning',
      'event reasoning_activity',
    ]);
    expect(itemsOf(entries)[1]).toMatchObject({
      kind: 'reasoning',
      item: { source: 'test', data: { opaque: 1 } },
      reason: 'completed',
    });
  });
});
