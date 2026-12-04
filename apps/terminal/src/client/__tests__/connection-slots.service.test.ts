import { describe, expect, it } from 'vitest';
import { ConnectionSlots } from '../connection-slots.service.js';

const never = () => new AbortController().signal;

describe('ConnectionSlots', () => {
  it('gives a slot at once while one is free, and makes the next caller wait', async () => {
    const slots = new ConnectionSlots(1);
    let second = false;

    expect(await slots.take(never())).toBe(true);
    void slots.take(never()).then(() => (second = true));
    await Promise.resolve();
    expect(second).toBe(false);
  });

  it('hands a released slot to the callers in the order they asked', async () => {
    const slots = new ConnectionSlots(1);
    const order: string[] = [];

    await slots.take(never());

    const first = slots.take(never()).then(() => order.push('first'));
    const second = slots.take(never()).then(() => order.push('second'));

    slots.release();
    await first;
    expect(order).toEqual(['first']);
    slots.release();
    await second;
    expect(order).toEqual(['first', 'second']);
  });

  it('frees a slot nobody waits for, so the next caller gets it at once', async () => {
    const slots = new ConnectionSlots(1);

    await slots.take(never());
    slots.release();
    expect(await slots.take(never())).toBe(true);
  });

  it('gives up a caller that is waiting when its signal aborts, holding no slot, and keeps the order of the rest', async () => {
    const slots = new ConnectionSlots(1);
    const leave = new AbortController();

    await slots.take(never());

    const leaving = slots.take(leave.signal);
    const staying = slots.take(never());

    leave.abort();
    expect(await leaving).toBe(false);
    slots.release();
    expect(await staying).toBe(true);
  });

  it('gives nothing to a caller whose signal has already aborted', async () => {
    const slots = new ConnectionSlots(1);
    const leave = new AbortController();

    leave.abort();
    expect(await slots.take(leave.signal)).toBe(false);
    expect(await slots.take(never())).toBe(true);
  });
});
