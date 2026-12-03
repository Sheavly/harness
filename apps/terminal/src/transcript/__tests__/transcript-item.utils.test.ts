import { describe, expect, it } from 'vitest';
import {
  agentItem,
  liveMessageDelta,
  liveMessageStarted,
} from '@sheavly/client/testing/frames.fake';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { itemOfAgentEntry, itemOfLiveFrame } from '../transcript.utils.js';

const MESSAGE = '00000000-0000-4000-8000-000000000001';
const ITEM = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const reply = { kind: 'message', id: ITEM, text: 'Hello', reason: 'completed' };

/** The item an agent's frame shows. */
const itemOf = (frame: SubscribeFrame) => itemOfAgentEntry(channelEntrySchema.parse(frame));

describe('itemOfAgentEntry: a stored item', () => {
  it('shows a completed item, with the message it answers', () => {
    expect(itemOf(agentItem({ name: 'main', n: 1, item: reply, messageId: MESSAGE }))).toEqual({
      type: 'item_event',
      event: { type: 'item_completed', item: reply },
      messageId: MESSAGE,
    });
  });

  it('leaves out the message an item does not have', () => {
    const shown = itemOf(agentItem({ name: 'main', n: 1, item: reply }));

    expect(shown).toEqual({ type: 'item_event', event: { type: 'item_completed', item: reply } });
    expect(shown).not.toHaveProperty('messageId');
  });

  it('shows a tool call item whole: its header, its input and its result', () => {
    const tool = {
      kind: 'tool_call',
      id: ITEM,
      callId: 'call_1',
      name: 'run_command',
      description: 'Run the tests',
      turn: 0,
      input: { command: 'npm test' },
      result: { content: 'ok', isError: false, durationMs: 300 },
      reason: 'completed',
    };

    expect(itemOf(agentItem({ name: 'main', n: 2, item: tool }))).toEqual({
      type: 'item_event',
      event: { type: 'item_completed', item: tool },
    });
  });
});

describe('itemOfLiveFrame', () => {
  it('shows an item that started, with no message: a live frame has none', () => {
    const shown = itemOfLiveFrame(liveMessageStarted({ name: 'main', itemId: ITEM }));

    expect(shown).toEqual({
      type: 'item_event',
      event: { type: 'item_started', itemId: ITEM, kind: 'message' },
    });
    expect(shown).not.toHaveProperty('messageId');
  });

  it('shows the text a message grew by, with its offset', () => {
    expect(
      itemOfLiveFrame(liveMessageDelta({ name: 'main', itemId: ITEM, offset: 5, text: ' more' })),
    ).toEqual({
      type: 'item_event',
      event: { type: 'item_delta', itemId: ITEM, offset: 5, text: ' more' },
    });
  });
});
