import { MAX_LIVE_FRAME_BYTES, MAX_LIVE_HEADER_BYTES } from '@sheavly/protocol/live/live.constants';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { describe, expect, it } from 'vitest';
import { LiveFrameError } from '../../errors/client.errors.js';
import {
  chunkedResponse,
  clientFetching,
  encodedFrame,
  jsonBytes,
  liveFrameOf,
  rawFrame,
} from '../../testing/live-frames.fake.js';
import { followFrames } from '../follow-frames.helper.js';

const ID = conversationIdSchema.parse('11111111-1111-4111-8111-111111111111');
const STREAM = 'cam.view';
const goodHeader = liveFrameOf({ stream: STREAM, seq: 0 }).header;
const prefix = (length: number) => {
  const bytes = new Uint8Array(4);

  new DataView(bytes.buffer).setUint32(0, length, false);

  return bytes;
};

/** The reason the stream broke when the server sends `chunks`, failing the test when it did not break. */
async function reasonOf(chunks: Uint8Array[]): Promise<string> {
  const client = clientFetching(() => Promise.resolve(chunkedResponse(chunks)));

  try {
    for await (const _frame of await followFrames({ client, id: ID, streams: [STREAM] })) {
      continue;
    }
  } catch (caughtError) {
    if (caughtError instanceof LiveFrameError) return caughtError.reason;

    throw caughtError;
  }

  throw new Error('the stream did not break');
}

const headerFrame = (header: unknown) => {
  const bytes = jsonBytes(header);

  return rawFrame({
    headerLength: bytes.byteLength,
    header: bytes,
    payloadLength: 3,
    payload: Uint8Array.of(1, 2, 3),
  });
};

describe('a live frame stream from a server that cannot be trusted', () => {
  const whole = encodedFrame(liveFrameOf({ stream: STREAM, seq: 0, size: 16 }));

  it.each([
    ['inside the header length', whole.subarray(0, 2)],
    ['inside the header', whole.subarray(0, 12)],
    [
      'between the header and the payload length',
      whole.subarray(0, 4 + jsonBytes(goodHeader).byteLength),
    ],
    ['inside the payload length', whole.subarray(0, 6 + jsonBytes(goodHeader).byteLength)],
    ['inside the payload', whole.subarray(0, whole.byteLength - 1)],
  ])('is refused as truncated when it ends %s', async (_where, bytes) => {
    expect(await reasonOf([bytes])).toBe('truncated');
  });

  it.each([
    ['zero', 0],
    ['one over the cap', MAX_LIVE_HEADER_BYTES + 1],
    ['huge', 0xffffffff],
    ['a negative number as an unsigned', 0x80000000],
  ])(
    'refuses a header length that is %s before reading or allocating anything for it',
    async (_what, length) => {
      // Nothing follows the length: a reader that tried to read the header would call it truncated.
      expect(await reasonOf([prefix(length)])).toBe('header_length');
    },
  );

  it.each([
    ['zero', 0],
    ['one over the cap', MAX_LIVE_FRAME_BYTES + 1],
    ['huge', 0xffffffff],
  ])(
    'refuses a payload length that is %s before reading or allocating anything for it',
    async (_what, length) => {
      const header = jsonBytes(goodHeader);
      const start = rawFrame({
        headerLength: header.byteLength,
        header,
        payloadLength: length,
        payload: new Uint8Array(0),
      });

      expect(await reasonOf([start])).toBe('payload_length');
    },
  );

  it('accepts a payload of exactly the cap', async () => {
    const big = encodedFrame(liveFrameOf({ stream: STREAM, seq: 0, size: MAX_LIVE_FRAME_BYTES }));
    const client = clientFetching(() => Promise.resolve(chunkedResponse([big])));
    const reader = await followFrames({ client, id: ID, streams: [STREAM] });
    const first = await reader.next();

    expect(first.done === false && first.value.bytes.byteLength).toBe(MAX_LIVE_FRAME_BYTES);
  });

  it.each([
    ['text', new TextEncoder().encode('not json at all')],
    ['bytes that are not UTF-8', Uint8Array.of(0xff, 0xfe, 0xfd, 0x7b)],
    ['JSON cut short', new TextEncoder().encode('{"stream":"cam.')],
  ])('refuses a header that is %s', async (_what, header) => {
    const frame = rawFrame({
      headerLength: header.byteLength,
      header,
      payloadLength: 3,
      payload: Uint8Array.of(1, 2, 3),
    });

    expect(await reasonOf([frame])).toBe('header_not_json');
  });

  it.each([
    ['a media type outside the allow-list', { ...goodHeader, mediaType: 'image/gif' }],
    ['an html media type', { ...goodHeader, mediaType: 'text/html' }],
    ['a seq that is negative', { ...goodHeader, seq: -1 }],
    ['a seq that is not whole', { ...goodHeader, seq: 1.5 }],
    ['a seq that is text', { ...goodHeader, seq: '1' }],
    ['a width of zero', { ...goodHeader, width: 0 }],
    ['a height past the maximum', { ...goodHeader, height: 1_000_000 }],
    ['a field of its own', { ...goodHeader, extra: 1 }],
    ['a stream that is not a name', { ...goodHeader, stream: '../x' }],
    ['no stream at all', { mediaType: 'image/png', seq: 0, width: 1, height: 1, at: 1 }],
    ['a JSON array', [goodHeader]],
    ['null', null],
  ])('refuses a header with %s', async (_what, header) => {
    expect(await reasonOf([headerFrame(header)])).toBe('header_invalid');
  });

  it('refuses a frame of a stream that was not asked for', async () => {
    expect(await reasonOf([headerFrame({ ...goodHeader, stream: 'cam.other' })])).toBe(
      'unexpected_stream',
    );
  });

  it.each([
    ['repeats', [3, 3]],
    ['goes back', [5, 2]],
  ])('refuses a seq that %s within a stream', async (_what, seqs) => {
    const frames = seqs.map((seq) => encodedFrame(liveFrameOf({ stream: STREAM, seq })));

    expect(await reasonOf(frames)).toBe('out_of_order');
  });
});
