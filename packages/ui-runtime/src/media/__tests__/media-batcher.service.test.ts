import type { MediaInput, MediaInputBatch } from '@sheavly/protocol/view/media.types';
import { describe, expect, it, vi } from 'vitest';
import { fakeTimers } from '../../testing/fake-timers.fake.js';
import { key, pointer, text, wheel } from '../../testing/media-events.fake.js';
import { MediaBatcher } from '../media-batcher.service.js';

function start(
  params: { maxRate?: number; send?: (batch: MediaInputBatch) => Promise<void> } = {},
) {
  const { maxRate = 30, send } = params;
  const timers = fakeTimers();
  const batches: { at: number; batch: MediaInputBatch }[] = [];
  const thrown: unknown[] = [];
  const batcher = new MediaBatcher({
    timers,
    maxRate: () => maxRate,
    send: (batch) => {
      batches.push({ at: timers.now(), batch });

      return send ? send(batch) : Promise.resolve();
    },
    onThrow: (value) => thrown.push(value),
  });

  return { batcher, timers, batches, thrown };
}

/** Lets a batch's delivery settle (a promise), which the fake timers do not run. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('the window', () => {
  it('holds an event for 50 ms and sends everything that came meanwhile as one batch', () => {
    const { batcher, timers, batches } = start();

    batcher.push(pointer({ phase: 'down' }));
    timers.advance(20);
    batcher.push(text('a'));
    timers.advance(29);

    expect(batches).toHaveLength(0);

    timers.advance(1);

    expect(batches).toHaveLength(1);
    expect(batches[0]?.batch.map(({ t }) => t)).toEqual(['pointer', 'text']);
  });

  it('keeps the order the events came in', () => {
    const { batcher, timers, batches } = start();
    const events = [pointer({ phase: 'down' }), key({ key: 'a' }), key({ key: 'a', phase: 'up' })];

    for (const event of events) batcher.push(event);

    timers.advance(50);

    expect(batches[0]?.batch).toEqual(events);
  });

  it('sends at once a batch that is full, with 64 events and no more', () => {
    const { batcher, batches } = start();

    for (let index = 0; index < 64; index += 1) batcher.push(wheel(index + 1));

    expect(batches).toHaveLength(1);
    expect(batches[0]?.batch).toHaveLength(64);
  });

  it('never makes a batch of more than 64 events: the rest goes in the next', async () => {
    const { batcher, timers, batches } = start();

    for (let index = 0; index < 64; index += 1) batcher.push(wheel(index + 1));

    batcher.push(text('x'));
    await settle();
    timers.advance(100);

    expect(batches.map(({ batch }) => batch.length)).toEqual([64, 1]);
  });
});

describe('moves of the pointer', () => {
  it('collapse into the last one, so a fast pointer is one event', () => {
    const { batcher, timers, batches } = start();

    for (let index = 0; index < 500; index += 1) {
      batcher.push(pointer({ x: index / 1000, y: 0.1 }));
    }

    timers.advance(50);

    expect(batches).toHaveLength(1);
    expect(batches[0]?.batch).toHaveLength(1);
    expect(batches[0]?.batch[0]).toMatchObject({ t: 'pointer', phase: 'move', x: 0.499 });
  });

  it('are not collapsed over a press, a release or a key', () => {
    const { batcher, timers, batches } = start();
    const events: MediaInput[] = [
      pointer({ x: 0.1 }),
      pointer({ phase: 'down' }),
      pointer({ x: 0.2 }),
      pointer({ x: 0.3 }),
      pointer({ phase: 'up' }),
    ];

    for (const event of events) batcher.push(event);

    timers.advance(50);

    expect(
      batches[0]?.batch.map((event) => (event.t === 'pointer' ? event.phase : event.t)),
    ).toEqual(['move', 'down', 'move', 'up']);
  });
});

describe('the rate', () => {
  it('sends at most maxRate batches in any second, a gap of at least ceil(1000 / maxRate) ms', async () => {
    const { batcher, timers, batches } = start({ maxRate: 10 });

    for (let tick = 0; tick < 300; tick += 1) {
      batcher.push(pointer({ phase: 'down' }));
      timers.advance(10);
      await settle();
    }

    const times = batches.map(({ at }) => at);

    expect(times.length).toBeGreaterThan(5);

    for (let index = 1; index < times.length; index += 1) {
      expect((times[index] ?? 0) - (times[index - 1] ?? 0)).toBeGreaterThanOrEqual(100);
    }

    const inAnySecond = times.map(
      (from) => times.filter((time) => time >= from && time < from + 1000).length,
    );

    expect(Math.max(...inAnySecond)).toBeLessThanOrEqual(10);
  });

  it('never goes above 30 a second whatever the component asked', async () => {
    const { batcher, timers, batches } = start({ maxRate: 1000 });

    for (let tick = 0; tick < 200; tick += 1) {
      batcher.push(pointer({ phase: 'down' }));
      timers.advance(5);
      await settle();
    }

    const times = batches.map(({ at }) => at);
    const inAnySecond = times.map(
      (from) => times.filter((time) => time >= from && time < from + 1000).length,
    );

    expect(Math.max(...inAnySecond)).toBeLessThanOrEqual(30);
  });

  it('does not send while a batch is still in flight, and sends what waited when it settles', async () => {
    let settleFirst: () => void = () => undefined;
    let calls = 0;
    const { batcher, timers, batches } = start({
      send: () => {
        calls += 1;

        return calls === 1
          ? new Promise<void>((resolve) => {
              settleFirst = resolve;
            })
          : Promise.resolve();
      },
    });

    batcher.push(pointer({ phase: 'down' }));
    timers.advance(50);
    batcher.push(pointer({ phase: 'up' }));
    timers.advance(500);

    expect(batches).toHaveLength(1);

    settleFirst();
    await settle();
    timers.advance(100);

    expect(batches).toHaveLength(2);
  });

  it('waits for the rate when the window is over: the second batch is a gap after the first', async () => {
    const { batcher, timers, batches } = start({ maxRate: 10 });

    batcher.push(pointer({ phase: 'down' }));
    timers.advance(50);
    await settle();
    batcher.push(pointer({ phase: 'up' }));
    timers.advance(60);

    expect(batches).toHaveLength(1);

    timers.advance(40);

    expect(batches).toHaveLength(2);
    expect((batches[1]?.at ?? 0) - (batches[0]?.at ?? 0)).toBe(100);
  });
});

describe('the queue is bounded', () => {
  it('drops the oldest wheel turn to make room for an event that matters, then the newest event', () => {
    const { batcher } = start({ maxRate: 1 });

    // The first 64 go out at once (a full batch); the next 64 wait, as one is in flight.
    for (let index = 0; index < 128; index += 1) batcher.push(wheel(index + 1));

    expect(batcher.push(key({ key: 'a' }))).toBe('queued');
    expect(batcher.push(key({ key: 'b' }))).toBe('queued');
    expect(batcher.dropped()).toBe(2);
  });

  it('drops the newest event when only events that matter are queued', () => {
    const { batcher } = start({ maxRate: 1 });

    for (let index = 0; index < 128; index += 1) batcher.push(key({ key: 'a' }));

    expect(batcher.push(key({ key: 'c' }))).toBe('dropped');
    expect(batcher.dropped()).toBe(1);
  });
});

describe('what stops it', () => {
  it('sends nothing after close and leaves no timer', () => {
    const { batcher, timers, batches } = start();

    batcher.push(pointer({ phase: 'down' }));
    batcher.close();
    timers.advance(1000);

    expect(batches).toHaveLength(0);
    expect(timers.pending()).toBe(0);
    expect(batcher.push(pointer({ phase: 'down' }))).toBe('dropped');
  });

  it('reports what the send throws and keeps going', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    const { batcher, timers, thrown } = start({ send });

    batcher.push(pointer({ phase: 'down' }));
    timers.advance(50);
    await settle();
    batcher.push(pointer({ phase: 'up' }));
    timers.advance(50);
    await settle();

    expect(thrown).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sends what is queued as soon as the rate allows when asked to flush', () => {
    const { batcher, batches } = start();

    batcher.push(key({ key: 'a' }));
    batcher.flushSoon();

    expect(batches).toHaveLength(1);
  });
});
