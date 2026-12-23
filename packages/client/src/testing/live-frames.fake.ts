import { LIVE_CONTENT_TYPE } from '@sheavly/protocol/live/live.constants';
import { encodeLiveFrame } from '@sheavly/protocol/live/live-frame.utils';
import { createClient } from '../client/client.helper.js';
import type { FollowedFrame } from '../live/live.types.js';

/** Test-only: a client with a token of the shape the real one has, whose requests `fetch` answers. */
export function clientFetching(fetch: typeof globalThis.fetch) {
  return createClient({ url: 'http://server.test', token: 'secret-token-0123456789', fetch });
}

/** Test-only: a frame of `stream` numbered `seq`, a PNG of `size` bytes, with fields a test overrides. */
export function liveFrameOf(params: {
  stream: string;
  seq: number;
  size?: number;
  header?: Partial<FollowedFrame['header']>;
}): FollowedFrame {
  const bytes = new Uint8Array(params.size ?? 8);

  bytes.fill(params.seq % 256);

  return {
    header: {
      stream: params.stream,
      seq: params.seq,
      mediaType: 'image/png',
      width: 4,
      height: 3,
      at: 1,
      ...params.header,
    },
    bytes,
  };
}

/** Test-only: the bytes of `frame` as the backend writes them. */
export function encodedFrame(frame: FollowedFrame): Uint8Array {
  return encodeLiveFrame(frame);
}

/**
 * Test-only: a frame's bytes written by hand, so a test can write what no honest writer would: any
 * header length, a header that is not JSON, a payload shorter than its length.
 */
export function rawFrame(params: {
  headerLength: number;
  header: Uint8Array;
  payloadLength: number;
  payload: Uint8Array;
}): Uint8Array {
  const out = new Uint8Array(8 + params.header.byteLength + params.payload.byteLength);
  const view = new DataView(out.buffer);

  view.setUint32(0, params.headerLength, false);
  out.set(params.header, 4);
  view.setUint32(4 + params.header.byteLength, params.payloadLength, false);
  out.set(params.payload, 8 + params.header.byteLength);

  return out;
}

/** Test-only: the JSON of a header as bytes. */
export const jsonBytes = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(value));

/** Test-only: a live answer whose body is `chunks`, each as one read, then ends. */
export function chunkedResponse(chunks: readonly Uint8Array[], type = LIVE_CONTENT_TYPE): Response {
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[next];

      next += 1;

      if (chunk === undefined) controller.close();
      else controller.enqueue(chunk);
    },
  });

  return new Response(body, { headers: { 'content-type': type } });
}

/**
 * Test-only: a live answer whose frames are `items`, taken one at a time as the reader asks (as a
 * server that only writes what drains does), so a reader that stops reading stops the producer.
 */
export function framesResponse(items: AsyncIterable<FollowedFrame>): Response {
  const source = items[Symbol.asyncIterator]();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await source.next();

      if (next.done) controller.close();
      else controller.enqueue(encodedFrame(next.value));
    },
    async cancel() {
      await source.return?.();
    },
  });

  return new Response(body, { headers: { 'content-type': LIVE_CONTENT_TYPE } });
}
