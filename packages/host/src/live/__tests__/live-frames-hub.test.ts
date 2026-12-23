import { MAX_LIVE_FRAME_BYTES, MAX_LIVE_STREAMS } from '@sheavly/protocol/live/live.constants';
import { describe, expect, it } from 'vitest';
import { SubscriptionError } from '../../errors/subscription.errors.js';
import { frameOf, nextOrWaiting, openHub, taken } from '../../testing/live-world.fake.js';
import { MAX_LIVE_SUBSCRIBERS } from '../live.constants.js';

const STREAM = 'cam.view';

/** The reason a follow was refused, failing the test when it was not. */
function refusalOf(call: () => unknown): string {
  try {
    call();
  } catch (caughtError) {
    if (caughtError instanceof SubscriptionError) return caughtError.reason;

    throw caughtError;
  }

  throw new Error('expected a SubscriptionError');
}

/** How many followers `hub` takes in a row before it refuses one: the slots that were free. */
function followedByEverySlot(hub: ReturnType<typeof openHub>): number {
  let joined = 0;

  for (;;) {
    try {
      hub.follow({ streams: [STREAM] });
    } catch (caughtError) {
      if (caughtError instanceof SubscriptionError) return joined;

      throw caughtError;
    }

    joined += 1;
  }
}

describe('a follower of live frames', () => {
  it('reads the frames pushed after it joined, in order, when it keeps up', async () => {
    const hub = openHub([STREAM]);
    const reader = hub.follow({ streams: [STREAM] });

    for (const seq of [0, 1, 2]) {
      hub.sink.frame(frameOf({ stream: STREAM, seq }));
      expect(await taken({ reader, count: 1 })).toEqual([seq]);
    }
  });

  it('waits for a frame and is woken by the push', async () => {
    const hub = openHub([STREAM]);
    const reader = hub.follow({ streams: [STREAM] });
    const reading = taken({ reader, count: 1 });

    hub.sink.frame(frameOf({ stream: STREAM, seq: 7 }));

    expect(await reading).toEqual([7]);
  });

  it('that is paused reads only the newest frame, never a backlog', async () => {
    const hub = openHub([STREAM]);
    const reader = hub.follow({ streams: [STREAM] });

    for (let seq = 0; seq < 100; seq += 1) hub.sink.frame(frameOf({ stream: STREAM, seq }));

    expect(await taken({ reader, count: 1 })).toEqual([99]);
    expect(hub.heldBytes()).toBe(0);
    expect(await nextOrWaiting(reader)).toBe('waiting');
    await reader.return?.();
  });

  it('holds at most one frame of each stream, so 10,000 frames to a paused reader stay bounded', async () => {
    const streams = ['cam.a', 'cam.b', 'cam.c', 'cam.d'];
    const hub = openHub(streams);
    const reader = hub.follow({ streams });
    const size = 64 * 1024;
    let most = 0;

    for (let seq = 0; seq < 10_000; seq += 1) {
      hub.sink.frame(frameOf({ stream: streams[seq % 4] ?? STREAM, seq, size }));
      most = Math.max(most, hub.heldBytes());
    }

    expect(most).toBeLessThanOrEqual(4 * size);
    expect(hub.heldBytes()).toBe(4 * size);
    expect(MAX_LIVE_SUBSCRIBERS * MAX_LIVE_STREAMS * MAX_LIVE_FRAME_BYTES).toBe(128 * 1024 * 1024);
    // The newest of each stream is what it reads, the stream updated longest ago first.
    expect(await taken({ reader, count: 4 })).toEqual([9996, 9997, 9998, 9999]);
    expect(hub.heldBytes()).toBe(0);
  });

  it('is independent of another follower: a slow one does not hold back a fast one', async () => {
    const hub = openHub([STREAM]);
    const slow = hub.follow({ streams: [STREAM] });
    const fast = hub.follow({ streams: [STREAM] });
    const heard: number[] = [];

    for (let seq = 0; seq < 5; seq += 1) {
      hub.sink.frame(frameOf({ stream: STREAM, seq }));
      heard.push(...(await taken({ reader: fast, count: 1 })));
    }

    expect(heard).toEqual([0, 1, 2, 3, 4]);
    expect(await taken({ reader: slow, count: 1 })).toEqual([4]);
  });

  it('that joins late gets only the frames pushed after it joined, never a replay', async () => {
    const hub = openHub([STREAM]);

    for (let seq = 0; seq < 3; seq += 1) hub.sink.frame(frameOf({ stream: STREAM, seq }));

    const late = hub.follow({ streams: [STREAM] });

    expect(hub.heldBytes()).toBe(0);
    hub.sink.frame(frameOf({ stream: STREAM, seq: 3 }));
    expect(await taken({ reader: late, count: 1 })).toEqual([3]);
    expect(await nextOrWaiting(late)).toBe('waiting');
    await late.return?.();
  });

  it('gets nothing of a stream it did not ask for', async () => {
    const hub = openHub([STREAM, 'cam.other']);
    const reader = hub.follow({ streams: [STREAM] });

    hub.sink.frame(frameOf({ stream: 'cam.other', seq: 1 }));

    expect(hub.heldBytes()).toBe(0);
    expect(await nextOrWaiting(reader)).toBe('waiting');
    await reader.return?.();
  });

  it('gets nothing of a stream no extension has open, and a frame of it is dropped', async () => {
    const hub = openHub([]);
    const reader = hub.follow({ streams: [STREAM] });

    hub.sink.frame(frameOf({ stream: STREAM, seq: 1 }));

    expect(hub.heldBytes()).toBe(0);
    hub.sink.open(STREAM);
    hub.sink.frame(frameOf({ stream: STREAM, seq: 2 }));
    expect(await taken({ reader, count: 1 })).toEqual([2]);
  });

  it('loses the unread frame of a stream that closes, and gets none after it', async () => {
    const hub = openHub([STREAM]);
    const reader = hub.follow({ streams: [STREAM] });

    hub.sink.frame(frameOf({ stream: STREAM, seq: 1 }));
    hub.sink.close(STREAM);
    hub.sink.frame(frameOf({ stream: STREAM, seq: 2 }));

    expect(hub.heldBytes()).toBe(0);
    expect(await nextOrWaiting(reader)).toBe('waiting');
    await reader.return?.();
  });

  it('reads a quiet stream even while another one floods', async () => {
    const hub = openHub(['cam.quiet', 'cam.loud']);
    const reader = hub.follow({ streams: ['cam.quiet', 'cam.loud'] });

    hub.sink.frame(frameOf({ stream: 'cam.quiet', seq: 1 }));

    for (let seq = 10; seq < 20; seq += 1) hub.sink.frame(frameOf({ stream: 'cam.loud', seq }));

    expect(await taken({ reader, count: 2 })).toEqual([1, 19]);
  });
});

describe('the followers of a conversation', () => {
  it('are at most the cap: one more is refused as too_many_subscriptions, and a follower that leaves frees its slot', () => {
    const hub = openHub([STREAM]);
    const controllers = Array.from({ length: MAX_LIVE_SUBSCRIBERS }, () => new AbortController());

    for (const controller of controllers) {
      hub.follow({ streams: [STREAM], signal: controller.signal });
    }

    expect(refusalOf(() => hub.follow({ streams: [STREAM] }))).toBe('too_many_subscriptions');
    controllers[0]?.abort();
    expect(() => hub.follow({ streams: [STREAM] })).not.toThrow();
    expect(refusalOf(() => hub.follow({ streams: [STREAM] }))).toBe('too_many_subscriptions');
  });

  it('give the slot back when the reader returns, and when the signal aborts, even unread', async () => {
    const hub = openHub([STREAM]);
    const controller = new AbortController();
    const aborted = hub.follow({ streams: [STREAM], signal: controller.signal });
    const returned = hub.follow({ streams: [STREAM] });

    hub.sink.frame(frameOf({ stream: STREAM, seq: 1 }));
    controller.abort();
    await returned.return?.();

    expect(hub.heldBytes()).toBe(0);
    expect(await aborted.next()).toEqual({ done: true, value: undefined });
    expect(await returned.next()).toEqual({ done: true, value: undefined });
    expect(followedByEverySlot(hub)).toBe(MAX_LIVE_SUBSCRIBERS);
  });

  it('end when the signal aborts while the reader waits', async () => {
    const hub = openHub([STREAM]);
    const controller = new AbortController();
    const reader = hub.follow({ streams: [STREAM], signal: controller.signal });
    const reading = reader.next();

    controller.abort();

    expect(await reading).toEqual({ done: true, value: undefined });
  });

  it('end at once for a signal that is already aborted, taking no slot', async () => {
    const hub = openHub([STREAM]);
    const reader = hub.follow({ streams: [STREAM], signal: AbortSignal.abort() });

    expect(await reader.next()).toEqual({ done: true, value: undefined });
    expect(followedByEverySlot(hub)).toBe(MAX_LIVE_SUBSCRIBERS);
  });

  it('end when the hub closes, which refuses frames and gives a later follower nothing', async () => {
    const hub = openHub([STREAM]);
    const reader = hub.follow({ streams: [STREAM] });
    const reading = reader.next();

    hub.close();
    hub.sink.frame(frameOf({ stream: STREAM, seq: 1 }));

    expect(await reading).toEqual({ done: true, value: undefined });
    expect(await hub.follow({ streams: [STREAM] }).next()).toEqual({
      done: true,
      value: undefined,
    });
    expect(hub.heldBytes()).toBe(0);
  });

  it.each([
    ['no stream', []],
    ['five streams', ['a.1', 'a.2', 'a.3', 'a.4', 'a.5']],
    ['a stream named twice', ['a.1', 'a.1']],
  ])('refuse %s as bad_request', (_name, streams) => {
    expect(refusalOf(() => openHub([]).follow({ streams }))).toBe('bad_request');
  });
});
