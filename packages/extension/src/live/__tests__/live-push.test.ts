import { LIVE_MEDIA_TYPES, MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import { describe, expect, it } from 'vitest';
import {
  framePush,
  imageBytes,
  liveRefusalOf,
  openLiveStream as openStream,
} from '../../testing/live-world.fake.js';
import type { LivePushParams } from '../live.types.js';

const NAME = 'cam.view';

/** Pushes `fields` over a good frame, which the host must refuse: the problem it named, and what was forwarded. */
async function problemOf(fields: Record<string, unknown>) {
  const { world, stream } = await openStream();
  const hostile: unknown = { ...framePush(), ...fields };
  const refusal = liveRefusalOf(() => stream.push(hostile as LivePushParams));

  return { problem: refusal.problem, forwarded: world.frames.length };
}

describe('a pushed frame', () => {
  it.each(LIVE_MEDIA_TYPES)(
    'is forwarded as %s, tagged with the extension’s own stream',
    async (mediaType) => {
      const { world, stream } = await openStream();

      expect(stream.push({ ...framePush(mediaType), width: 640, height: 480 })).toBe('sent');
      expect(world.frames).toHaveLength(1);
      expect(world.frames[0]).toMatchObject({
        stream: NAME,
        seq: 0,
        mediaType,
        width: 640,
        height: 480,
        at: 1_000,
      });
    },
  );

  it('reaches the sink as a copy, so the extension may change its buffer afterwards', async () => {
    const { world, stream } = await openStream();
    const params = framePush();

    stream.push(params);
    params.bytes.fill(7);

    expect(world.frames[0]?.bytes).not.toBe(params.bytes);
    expect([...(world.frames[0]?.bytes ?? [])]).toEqual([
      ...imageBytes({ mediaType: 'image/png' }),
    ]);
  });

  it('is accepted at exactly 2 MiB and refused one byte over, before it is forwarded', async () => {
    const { world, stream } = await openStream();
    const big = (size: number) => ({
      ...framePush(),
      bytes: imageBytes({ mediaType: 'image/png', size }),
    });

    expect(stream.push(big(MAX_LIVE_FRAME_BYTES))).toBe('sent');
    expect(liveRefusalOf(() => stream.push(big(MAX_LIVE_FRAME_BYTES + 1))).problem).toBe(
      'too_large',
    );
    expect(world.frames).toHaveLength(1);
  });

  it.each([
    ['a png declared as jpeg', { mediaType: 'image/jpeg' }, 'media_mismatch'],
    [
      'a jpeg declared as png',
      { bytes: imageBytes({ mediaType: 'image/jpeg' }) },
      'media_mismatch',
    ],
    [
      'a webp declared as png',
      { bytes: imageBytes({ mediaType: 'image/webp' }) },
      'media_mismatch',
    ],
    [
      'a RIFF that is not webp',
      {
        mediaType: 'image/webp',
        bytes: Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]),
      },
      'media_mismatch',
    ],
    [
      'a truncated webp head',
      { mediaType: 'image/webp', bytes: Uint8Array.from([0x52, 0x49, 0x46, 0x46]) },
      'media_mismatch',
    ],
    [
      'text that claims to be png',
      { bytes: new TextEncoder().encode('<script>alert(1)</script>') },
      'media_mismatch',
    ],
    ['a gif', { mediaType: 'image/gif' }, 'media_type'],
    ['an svg', { mediaType: 'image/svg+xml' }, 'media_type'],
    ['html', { mediaType: 'text/html' }, 'media_type'],
    ['an empty media type', { mediaType: '' }, 'media_type'],
    ['a media type in capitals', { mediaType: 'IMAGE/PNG' }, 'media_type'],
    ['no bytes', { bytes: new Uint8Array(0) }, 'empty'],
    ['bytes that are a string', { bytes: 'PNG' }, 'not_bytes'],
    ['bytes that are an array', { bytes: [0x89, 0x50] }, 'not_bytes'],
    ['a zero width', { width: 0 }, 'bad_width'],
    ['a negative height', { height: -1 }, 'bad_height'],
    ['a fractional width', { width: 1.5 }, 'bad_width'],
    ['a width that is not a number', { width: '4' }, 'bad_width'],
    ['a width of NaN', { width: Number.NaN }, 'bad_width'],
    ['a width past the maximum', { width: 16_385 }, 'bad_width'],
    ['an infinite height', { height: Number.POSITIVE_INFINITY }, 'bad_height'],
    ['a stream name of its own', { stream: 'other.stream' }, 'unknown_field'],
    ['a sequence number of its own', { seq: 99 }, 'unknown_field'],
    ['a time of its own', { at: 5 }, 'unknown_field'],
  ])('is refused as %s, and nothing is forwarded', async (_name, fields, problem) => {
    const refused = await problemOf(fields);

    expect(refused).toEqual({ problem, forwarded: 0 });
  });

  it('is refused when what was pushed is not an object, or cannot be read', async () => {
    const { world, stream } = await openStream();
    const throwing = {
      get bytes(): never {
        throw new Error('getter');
      },
      mediaType: 'image/png',
      width: 1,
      height: 1,
    };

    for (const value of [null, undefined, 'png', 5]) {
      expect(liveRefusalOf(() => stream.push(value as unknown as LivePushParams)).problem).toBe(
        'unreadable',
      );
    }

    expect(liveRefusalOf(() => stream.push(throwing as unknown as LivePushParams)).problem).toBe(
      'unreadable',
    );
    expect(world.frames).toEqual([]);
  });

  it('reads the extension’s object once, so a getter cannot show the check one frame and the sink another', async () => {
    const { world, stream } = await openStream();
    let reads = 0;
    const shifty = {
      get bytes() {
        reads += 1;

        return reads === 1 ? imageBytes({ mediaType: 'image/png' }) : new Uint8Array([1, 2, 3]);
      },
      mediaType: 'image/png',
      width: 2,
      height: 2,
    };

    stream.push(shifty as LivePushParams);

    expect(reads).toBe(1);
    expect([...(world.frames[0]?.bytes ?? [])]).toEqual([
      ...imageBytes({ mediaType: 'image/png' }),
    ]);
  });
});
