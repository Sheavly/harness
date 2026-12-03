import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { describe, expect, it } from 'vitest';
import { PreChannelError } from '../../../errors/pre-channel.errors.js';
import { ORDER_CEILING, ORDER_SLOT } from '../pre-channel.constants.js';
import { OrderStamper } from '../pre-channel-order.service.js';

const entry = (cursor: string): ChannelEntry => ({ channel: 'a1', cursor, at: 1, type: 'event' });

const orderOf = (stamper: OrderStamper, seq: number) =>
  Number(stamper.stampAndAdvance({ entry: entry('s1'), seq }).order);

describe('the write order stamped from the stream’s seq', () => {
  it('gives two channels never the same number, whatever stream entry they were made from', () => {
    const tree = new OrderStamper({ lane: 0, lanes: 3 });
    const agent = new OrderStamper({ lane: 1, lanes: 3 });
    const command = new OrderStamper({ lane: 2, lanes: 3 });

    expect([orderOf(tree, 4), orderOf(agent, 4), orderOf(command, 4)]).toEqual([
      4 * 3 * ORDER_SLOT,
      (4 * 3 + 1) * ORDER_SLOT,
      (4 * 3 + 2) * ORDER_SLOT,
    ]);
  });

  it('puts an entry of a later seq after one of an earlier seq in any channel', () => {
    const early = new OrderStamper({ lane: 2, lanes: 3 });
    const late = new OrderStamper({ lane: 0, lanes: 3 });

    expect(orderOf(early, 7)).toBeLessThan(orderOf(late, 8));
  });

  it('counts the entries of one channel at one seq, so each is after the one before', () => {
    const stamper = new OrderStamper({ lane: 1, lanes: 2 });
    const orders = [5, 5, 5, 6].map((seq) => orderOf(stamper, seq));

    expect(orders).toEqual([
      (5 * 2 + 1) * ORDER_SLOT,
      (5 * 2 + 1) * ORDER_SLOT + 1,
      (5 * 2 + 1) * ORDER_SLOT + 2,
      (6 * 2 + 1) * ORDER_SLOT,
    ]);
  });

  it('takes the seq the channel stamped last when asked for an older one, never going back', () => {
    const stamper = new OrderStamper({ lane: 1, lanes: 2 });
    const orders = [9, 8].map((seq) => orderOf(stamper, seq));

    expect(orders[1]).toBeGreaterThan(orders[0] ?? Number.POSITIVE_INFINITY);
  });

  it('refuses a channel that needs more than a slot at one seq, and a seq past the ceiling', () => {
    const crowded = new OrderStamper({ lane: 0, lanes: 1 });

    for (let index = 0; index < ORDER_SLOT; index += 1) orderOf(crowded, 1);

    expect(() => orderOf(crowded, 1)).toThrow(PreChannelError);
    expect(() => orderOf(new OrderStamper({ lane: 0, lanes: 1 }), ORDER_CEILING)).toThrow(
      expect.objectContaining({ reason: 'order_overflow', channel: 'a1' }),
    );
  });

  it('keeps every stamp a safe integer under the ceiling a continuing conversation can start from', () => {
    const stamper = new OrderStamper({ lane: 999, lanes: 1_000 });
    const order = orderOf(stamper, 1_000_000);

    expect(Number.isSafeInteger(order)).toBe(true);
    expect(order).toBeLessThan(ORDER_CEILING);
  });
});
