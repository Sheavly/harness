import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { describe, expect, it } from 'vitest';
import { createClient } from '../../client/client.helper.js';
import { AnswerError, RefusedError } from '../../errors/client.errors.js';
import { clientOn, fakeServer } from '../../testing/fake-server.fake.js';
import {
  chunkedResponse,
  clientFetching,
  encodedFrame,
  liveFrameOf,
} from '../../testing/live-frames.fake.js';
import { followFrames } from '../follow-frames.helper.js';
import type { FollowedFrame } from '../live.types.js';

const ID = conversationIdSchema.parse('11111111-1111-4111-8111-111111111111');
const STREAM = 'cam.view';
const OCTETS = { 'content-type': 'application/octet-stream' };

async function* yielding(frames: readonly FollowedFrame[]): AsyncGenerator<FollowedFrame> {
  await Promise.resolve();
  yield* frames;
}

/** Reads every frame of `reader`, as `{ stream, seq, first byte }`. */
async function summary(reader: AsyncGenerator<FollowedFrame>) {
  const seen: { stream: string; seq: number; first: number | undefined }[] = [];

  for await (const { header, bytes } of reader) {
    seen.push({ stream: header.stream, seq: header.seq, first: bytes[0] });
  }

  return seen;
}

/** A client whose live answer is a body that never ends and that `onCancel` hears is cancelled. */
function clientWithOpenBody(params: { onCancel: () => void; onAbort?: () => void }) {
  return clientFetching((_input, init) => {
    init?.signal?.addEventListener('abort', () => params.onAbort?.());

    return Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          pull(stream) {
            stream.enqueue(encodedFrame(liveFrameOf({ stream: STREAM, seq: 0 })));
          },
          cancel: params.onCancel,
        }),
        { headers: OCTETS },
      ),
    );
  });
}

describe('followFrames', () => {
  it('decodes the frames of the streams asked for, in order, over the live route', async () => {
    const server = fakeServer({
      streamLiveFrames: () =>
        yielding([
          liveFrameOf({ stream: STREAM, seq: 0 }),
          liveFrameOf({ stream: 'cam.other', seq: 0 }),
          liveFrameOf({ stream: STREAM, seq: 1, size: 100 }),
        ]),
    });
    const reader = await followFrames({
      client: clientOn(server),
      id: ID,
      streams: [STREAM, 'cam.other'],
    });
    const frames: FollowedFrame[] = [];

    for await (const frame of reader) frames.push(frame);

    expect(frames.map(({ header }) => [header.stream, header.seq])).toEqual([
      [STREAM, 0],
      ['cam.other', 0],
      [STREAM, 1],
    ]);
    expect(frames[2]?.bytes.byteLength).toBe(100);
    expect(frames[0]?.header).toEqual({
      stream: STREAM,
      seq: 0,
      mediaType: 'image/png',
      width: 4,
      height: 3,
      at: 1,
    });
    expect(server.calls).toEqual([
      {
        name: 'streamLiveFrames',
        call: { params: { id: ID }, body: { streams: [STREAM, 'cam.other'] } },
      },
    ]);
  });

  it('works through a gateway client, which sends no Authorization header', async () => {
    const seen: Request[] = [];
    const client = createClient({
      url: 'http://gateway.test/api',
      gateway: true,
      fetch: (input, init) => {
        seen.push(new Request(input, init));

        return Promise.resolve(
          chunkedResponse([encodedFrame(liveFrameOf({ stream: STREAM, seq: 4 }))]),
        );
      },
    });

    expect(await summary(await followFrames({ client, id: ID, streams: [STREAM] }))).toEqual([
      { stream: STREAM, seq: 4, first: 4 },
    ]);
    expect(seen[0]?.url).toBe(`http://gateway.test/api/conversations/${ID}/live`);
    expect(seen[0]?.method).toBe('QUERY');
    expect(seen[0]?.headers.has('authorization')).toBe(false);
  });

  it('decodes the same frames however the network cuts them, a byte at a time included', async () => {
    const whole = [0, 1, 2].flatMap((seq) => [
      ...encodedFrame(liveFrameOf({ stream: STREAM, seq, size: 20 })),
    ]);
    const client = clientFetching(() =>
      Promise.resolve(chunkedResponse(whole.map((byte) => Uint8Array.of(byte)))),
    );

    expect(await summary(await followFrames({ client, id: ID, streams: [STREAM] }))).toEqual([
      { stream: STREAM, seq: 0, first: 0 },
      { stream: STREAM, seq: 1, first: 1 },
      { stream: STREAM, seq: 2, first: 2 },
    ]);
  });

  it('ends without error when the body ends between two frames', async () => {
    const client = clientFetching(() => Promise.resolve(chunkedResponse([])));

    expect(await summary(await followFrames({ client, id: ID, streams: [STREAM] }))).toEqual([]);
  });

  it('ends quietly when its signal aborts', async () => {
    const controller = new AbortController();
    const client = clientFetching((_input, init) =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(stream) {
              init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason));
            },
          }),
          { headers: OCTETS },
        ),
      ),
    );
    const reader = await followFrames({
      client,
      id: ID,
      streams: [STREAM],
      signal: controller.signal,
    });
    const reading = reader.next();

    controller.abort();

    expect(await reading).toEqual({ done: true, value: undefined });
  });

  it('cancels the request and the body when the caller stops reading', async () => {
    let cancelled = false;
    let aborted = false;
    const client = clientWithOpenBody({
      onCancel: () => {
        cancelled = true;
      },
      onAbort: () => {
        aborted = true;
      },
    });

    for await (const _frame of await followFrames({ client, id: ID, streams: [STREAM] })) break;

    expect(cancelled).toBe(true);
    expect(aborted).toBe(true);
  });

  it('throws a refusal as the backend gave it, before any frame', async () => {
    const server = fakeServer({
      streamLiveFrames: () => ({ refuse: { status: 429, code: 'too_many_subscriptions' } }),
    });
    const refused = followFrames({ client: clientOn(server), id: ID, streams: [STREAM] });

    await expect(refused).rejects.toBeInstanceOf(RefusedError);
    await expect(refused).rejects.toMatchObject({ code: 'too_many_subscriptions' });
  });

  it('refuses an answer that is not application/octet-stream, and cancels its body', async () => {
    let cancelled = false;
    const client = clientFetching(() =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { 'content-type': 'text/html' } },
        ),
      ),
    );

    await expect(followFrames({ client, id: ID, streams: [STREAM] })).rejects.toBeInstanceOf(
      AnswerError,
    );
    expect(cancelled).toBe(true);
  });
});
