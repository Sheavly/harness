import { describe, expect, it } from 'vitest';
import { MAX_ITEM_TEXT_CHARS } from '@sheavly/protocol/item/item.constants';
import { messageStarted, reasoningStarted, toolStarted } from '../../testing/item-events.fake.js';
import type { OpenItem } from '../nodes.types.js';
import { grownText, openItemOf, snapshotOf } from '../open-items.utils.js';

const message = (text: string, tracking = true): Extract<OpenItem, { kind: 'message' }> => ({
  kind: 'message',
  started: messageStarted(1),
  text,
  tracking,
});

describe('the text an open message tracks', () => {
  it('grows by a delta that follows it', () => {
    expect(grownText({ item: message('ab'), delta: { offset: 2, text: 'cd' } })).toEqual({
      text: 'abcd',
      tracking: true,
    });
  });

  it('stops growing at a delta that would pass the most a message may hold, and keeps what it had', () => {
    const held = 'x'.repeat(MAX_ITEM_TEXT_CHARS - 1);

    expect(grownText({ item: message(held), delta: { offset: held.length, text: 'yz' } })).toEqual({
      text: held,
      tracking: false,
    });
  });

  it('stops growing at a delta that does not follow it, and never starts again', () => {
    expect(grownText({ item: message('ab'), delta: { offset: 5, text: 'x' } }).tracking).toBe(
      false,
    );
    expect(grownText({ item: message('ab', false), delta: { offset: 2, text: 'c' } })).toEqual({
      text: 'ab',
      tracking: false,
    });
  });
});

describe('what an item that starts opens', () => {
  it('is a message or a tool call, and nothing for reasoning, which is never open', () => {
    expect(openItemOf(messageStarted(1))?.kind).toBe('message');
    expect(openItemOf(toolStarted(2))?.kind).toBe('tool_call');
    expect(openItemOf(reasoningStarted(3))).toBeUndefined();
  });

  it('is told to a subscriber as its start and, for a message with text, one delta from offset 0', () => {
    const tool: OpenItem = { kind: 'tool_call', started: toolStarted(2) };

    expect(snapshotOf([message('Hi'), tool])).toEqual([
      messageStarted(1),
      { type: 'item_delta', itemId: messageStarted(1).itemId, offset: 0, text: 'Hi' },
      toolStarted(2),
    ]);
  });
});
