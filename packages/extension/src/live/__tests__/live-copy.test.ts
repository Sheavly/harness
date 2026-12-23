import { MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { ExtensionLiveError } from '../../errors/live.errors.js';
import {
  imageBytes,
  liveRefusalOf,
  openLiveStream as openStream,
} from '../../testing/live-world.fake.js';
import type { LivePushParams } from '../live.types.js';

// COPY FIRST, CHECK THE COPY, SEND THE COPY. Whatever an author passes as `bytes`, what the sink
// gets is a plain `Uint8Array` the host made and judged, and nothing the author passed is read
// after that. Each case here is a way a value answers one thing to a check and another to a copy.

const PNG_HEAD = [...imageBytes({ mediaType: 'image/png' })];

/** A push of `bytes` with good fields: what the author may pass, typed as a hostile caller sends it. */
function pushOf(bytes: unknown): LivePushParams {
  const hostile: unknown = { bytes, mediaType: 'image/png', width: 2, height: 2 };

  return hostile as LivePushParams;
}

/** A PNG-headed `size` bytes in a buffer the test owns. */
function png(size: number): Uint8Array {
  return imageBytes({ mediaType: 'image/png', size });
}

/** What pushing `bytes` does: the problem it was refused with, or the bytes the sink received. */
async function outcomeOf(bytes: unknown) {
  const { world, stream } = await openStream();

  try {
    stream.push(pushOf(bytes));
  } catch (caughtError) {
    if (!(caughtError instanceof ExtensionLiveError)) throw caughtError;

    return { problem: caughtError.problem, sink: world.frames.length };
  }

  return { problem: undefined, sink: world.frames.length, received: world.frames[0]?.bytes };
}

describe('a pushed frame whose bytes lie', () => {
  it('is refused when a subclass claims a short length over 3 MiB: the sink never gets a frame over 2 MiB', async () => {
    class Liar extends Uint8Array {
      override get byteLength(): number {
        return 100;
      }
    }

    const liar = new Liar(3 * 1024 * 1024);

    liar.set(PNG_HEAD);

    const { world, stream } = await openStream();

    expect(liveRefusalOf(() => stream.push(pushOf(liar))).problem).toBe('too_large');
    expect(world.frames).toEqual([]);
  });

  it('is sent as the true bytes when a subclass claims a LONG length over a short buffer', async () => {
    class Liar extends Uint8Array {
      override get byteLength(): number {
        return MAX_LIVE_FRAME_BYTES;
      }
    }

    const liar = new Liar(PNG_HEAD.length);

    liar.set(PNG_HEAD);

    const outcome = await outcomeOf(liar);

    expect(outcome.problem).toBeUndefined();
    expect(outcome.received?.byteLength).toBe(PNG_HEAD.length);
  });

  it('is refused when it is a view of a SharedArrayBuffer, whose bytes can change under the copy', async () => {
    const shared = new Uint8Array(new SharedArrayBuffer(64));

    shared.set(PNG_HEAD);

    expect(await outcomeOf(shared)).toEqual({ problem: 'not_bytes', sink: 0 });
  });

  it('is sent as the bytes that were there when it was copied when a subclass changes its other answers between reads', async () => {
    let reads = 0;

    class Shifty extends Uint8Array {
      override get length(): number {
        reads += 1;

        return reads === 1 ? super.length : 1;
      }

      override get byteOffset(): number {
        reads += 1;

        return 7;
      }
    }

    const shifty = new Shifty(png(32));

    shifty.set(PNG_HEAD);

    const outcome = await outcomeOf(shifty);

    expect(outcome.problem).toBeUndefined();
    expect([...(outcome.received ?? [])]).toEqual([...png(32)]);
  });

  it('is sent as the bytes at copy time, whatever the author does to its buffer after push returns', async () => {
    const { world, stream } = await openStream();
    const mine = png(64);

    stream.push(pushOf(mine));
    mine.fill(0xee);

    const received = world.frames[0]?.bytes;

    expect(received).not.toBe(mine);
    expect(received?.buffer).not.toBe(mine.buffer);
    expect([...(received ?? [])]).toEqual([...png(64)]);
  });

  it('is sent as its own bytes when it is a Buffer, and only the view’s window when it is a view into a bigger buffer', async () => {
    const buffer = Buffer.from(png(40));
    const window = new Uint8Array(200);

    window.fill(0x41);
    window.set(png(40), 100);

    const fromBuffer = await outcomeOf(buffer);
    const fromView = await outcomeOf(window.subarray(100, 140));

    expect(fromBuffer.problem).toBeUndefined();
    expect(fromBuffer.received?.byteLength).toBe(40);
    expect(fromView.problem).toBeUndefined();
    expect([...(fromView.received ?? [])]).toEqual([...png(40)]);
    expect(fromView.received?.buffer.byteLength).toBe(40);
  });

  it('is refused before it is copied when it is over the cap: a 256 MiB view allocates nothing the size of it', async () => {
    const { stream } = await openStream();
    // Allocated by the system on demand: its own cost is address space, not 256 MiB of pages.
    const huge = new Uint8Array(new ArrayBuffer(256 * 1024 * 1024));

    huge.set(PNG_HEAD);

    const before = process.memoryUsage().arrayBuffers;
    const refusal = liveRefusalOf(() => stream.push(pushOf(huge)));
    const grown = process.memoryUsage().arrayBuffers - before;

    expect(refusal.problem).toBe('too_large');
    // A copy of it would add 256 MiB at once; the refusal adds nothing near the cap.
    expect(grown).toBeLessThan(MAX_LIVE_FRAME_BYTES);
  });

  it('is refused at 2 MiB plus one and sent at exactly 2 MiB, judged on the copy', async () => {
    expect((await outcomeOf(png(MAX_LIVE_FRAME_BYTES))).problem).toBeUndefined();
    expect(await outcomeOf(png(MAX_LIVE_FRAME_BYTES + 1))).toEqual({
      problem: 'too_large',
      sink: 0,
    });
  });

  it('is refused as a media mismatch when the signature is not there: it is read from the copy', async () => {
    const wrong = png(16);

    wrong[0] = 0x00;

    expect(await outcomeOf(wrong)).toEqual({ problem: 'media_mismatch', sink: 0 });
  });

  it.each([
    ['an array of numbers', PNG_HEAD],
    ['an array-like object', { length: 8, 0: 0x89, 1: 0x50 }],
    ['a plain object', {}],
    ['a string', 'PNG'],
    ['a number', 8],
    ['null', null],
    ['undefined', undefined],
    ['an ArrayBuffer', new ArrayBuffer(16)],
    ['a DataView', new DataView(new ArrayBuffer(16))],
    ['a Uint16Array', new Uint16Array(16)],
    ['a Proxy of a Uint8Array', new Proxy(png(16), {})],
    [
      'an object that says it is a Uint8Array',
      { [Symbol.toStringTag]: 'Uint8Array', byteLength: 16, buffer: new ArrayBuffer(16) },
    ],
  ])(
    'is refused as not_bytes when it is %s, and nothing reaches the sink',
    async (_what, value) => {
      expect(await outcomeOf(value)).toEqual({ problem: 'not_bytes', sink: 0 });
    },
  );

  it('is accepted when it is a Uint8Array of another realm', async () => {
    const foreign: unknown = runInNewContext(
      'new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])',
    );

    expect(foreign instanceof Uint8Array).toBe(false);
    expect((await outcomeOf(foreign)).problem).toBeUndefined();
  });

  it('is refused, never let through, when its buffer was detached', async () => {
    const detached = png(16);

    const buffer = detached.buffer as ArrayBuffer;

    structuredClone(buffer, { transfer: [buffer] });

    const { world, stream } = await openStream();

    expect(['empty', 'unreadable', 'not_bytes']).toContain(
      liveRefusalOf(() => stream.push(pushOf(detached))).problem,
    );
    expect(world.frames).toEqual([]);
  });
});
