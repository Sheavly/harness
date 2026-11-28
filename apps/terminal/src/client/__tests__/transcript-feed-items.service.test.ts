import { describe, expect, it } from 'vitest';
import { liveMessageDelta, liveMessageStarted } from '@sheavly/client/testing/frames.fake';
import { quiet, transcribing } from '../../testing/transcript.fake.js';
import { until } from '../../testing/tree-feed.fake.js';

const MESSAGE = '00000000-0000-4000-8000-000000000001';
const ITEM = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const reply = { kind: 'message', id: ITEM, text: 'Hello', reason: 'completed' };

describe('RemoteConversation: the transcript feed of a channel in the item form', () => {
  it('tells of the live frames and the stored item in the order the channel sent them, among its events', async () => {
    const { channel, items } = await transcribing();

    channel.runStarted({ cause: 'prompt', messageId: MESSAGE, text: 'go' });
    channel.liveFrame(liveMessageStarted({ name: 'main', itemId: ITEM }));
    channel.liveFrame(liveMessageDelta({ name: 'main', itemId: ITEM, offset: 0, text: 'Hel' }));
    channel.liveFrame(liveMessageDelta({ name: 'main', itemId: ITEM, offset: 3, text: 'lo' }));
    channel.item({ item: reply, messageId: MESSAGE });
    channel.event({ event: { seq: 1, type: 'turn_end', turn: 0, stopReason: 'end_turn' } });
    await until(() => items.length === 6);

    expect(items.map((item) => (item.type === 'item_event' ? item.event.type : item.type))).toEqual(
      ['run_started', 'item_started', 'item_delta', 'item_delta', 'item_completed', 'event'],
    );
    expect(items[1]).toEqual({
      type: 'item_event',
      event: { type: 'item_started', itemId: ITEM, kind: 'message' },
    });
    expect(items[3]).toEqual({
      type: 'item_event',
      event: { type: 'item_delta', itemId: ITEM, offset: 3, text: 'lo' },
    });
    expect(items[4]).toEqual({
      type: 'item_event',
      event: { type: 'item_completed', item: reply },
      messageId: MESSAGE,
    });
  });

  it('does not tell of a live frame of another channel', async () => {
    const { channel, items } = await transcribing();

    channel.liveFrame(liveMessageStarted({ name: 'other', itemId: ITEM }));
    // Told after it, so that the items told are all there are by the time it arrives.
    channel.item({ item: reply });
    await until(() => items.length === 1);
    await quiet();

    expect(items).toEqual([{ type: 'item_event', event: { type: 'item_completed', item: reply } }]);
  });

  it('still tells of the events of a channel in the event form', async () => {
    const { channel, items } = await transcribing();
    const event = { seq: 1, type: 'text_delta', text: 'Hello' };

    channel.event({ event });
    await until(() => items.length === 1);

    expect(items).toEqual([{ type: 'event', event }]);
  });
});
