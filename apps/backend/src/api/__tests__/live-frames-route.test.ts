import { describe, expect, it } from 'vitest';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import type { FollowedFrame } from '@sheavly/client/live/live.types';
import { MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { framePush, imageBytes, liveRefusalOf } from '@sheavly/extension/testing/live-world.fake';
import { watchingCamera } from '../../testing/camera-watching.fake.js';
import { useServedExtensions } from '../../testing/served-extensions.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

// Live frames, through the real routes: an extension pushes frames with `context.live`, and a real
// `followFrames` over a real server reads them. Each test is the guard of one limit.

const served = useServedExtensions();
const MAIN = 'camera.main';

/** A conversation served with the camera extension, and a way to follow it. */
const watching = async () => watchingCamera(served);

/** The sequence numbers of `reader`'s frames up to and including `last`, then the reader is left. */
async function seqsUntil(params: { reader: AsyncGenerator<FollowedFrame>; last: number }) {
  const seqs: number[] = [];

  for await (const { header } of params.reader) {
    seqs.push(header.seq);

    if (header.seq >= params.last) break;
  }

  return seqs;
}

/** Follows once the server has noticed that a follower left: its abort reaches it a moment later. */
async function followWhenFree(
  follow: () => Promise<AsyncGenerator<FollowedFrame>>,
): Promise<AsyncGenerator<FollowedFrame>> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      return await follow();
    } catch (caughtError) {
      if (!(caughtError instanceof RefusedError)) throw caughtError;
    }

    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  throw new Error('the slot of the follower that left was never freed');
}

const withSize = (size: number) => ({
  ...framePush(),
  bytes: imageBytes({ mediaType: 'image/png', size }),
});

describe('live frames served to a subscriber', () => {
  it('reach a subscriber that joined before they were pushed, in order, with the extension’s own stream name', async () => {
    const { live, follow } = await watching();
    const reader = await follow([MAIN]);
    const stream = live().frames(MAIN);

    stream.push({ ...framePush('image/jpeg'), width: 640, height: 480 });

    const first = await reader.next();

    // Read between the pushes: a reader that keeps up sees every frame, in order.
    stream.push(framePush('image/png'));

    const second = await reader.next();

    expect(first.done === false && first.value.header).toMatchObject({
      stream: MAIN,
      seq: 0,
      mediaType: 'image/jpeg',
      width: 640,
      height: 480,
    });
    expect(first.done === false && [...first.value.bytes]).toEqual([
      ...imageBytes({ mediaType: 'image/jpeg' }),
    ]);
    expect(second.done === false && second.value.header).toMatchObject({ seq: 1 });
    await reader.return(undefined);
  });

  it('are never replayed: a subscriber that joins late sees only what is pushed after it joined', async () => {
    const { live, follow } = await watching();
    const stream = live().frames(MAIN);

    stream.push(framePush());
    stream.push(framePush());

    const reader = await follow([MAIN]);

    stream.push(framePush());

    const next = await reader.next();

    expect(next.done === false && next.value.header.seq).toBe(2);
    await reader.return(undefined);
  });

  it('are only those of the streams asked for', async () => {
    const { live, follow } = await watching();
    const reader = await follow(['camera.side']);

    live().frames(MAIN).push(framePush());
    live().frames('camera.side').push(framePush('image/webp'));

    const next = await reader.next();

    expect(next.done === false && next.value.header).toMatchObject({
      stream: 'camera.side',
      mediaType: 'image/webp',
    });
    await reader.return(undefined);
  });

  it('go to a subscriber that is paused as the newest frame only, never a backlog', async () => {
    const { world, live, follow } = await watching();
    const stream = live().frames(MAIN);
    // Not read: its body fills the sockets and the server stops taking frames from the hub.
    const reader = await follow([MAIN]);
    const frames = 30;

    // A turn of the event loop between the pushes, so the server takes what it is able to: a
    // server that queued instead of waiting for the socket to drain would hold every one of them.
    for (let seq = 0; seq < frames; seq += 1) {
      stream.push(withSize(MAX_LIVE_FRAME_BYTES));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const { hub } = hubOf(world);

    // What is held for it is one frame, whatever was pushed.
    expect(hub.heldBytes()).toBeLessThanOrEqual(MAX_LIVE_FRAME_BYTES);

    const seqs = await seqsUntil({ reader, last: frames - 1 });

    expect(seqs.at(-1)).toBe(frames - 1);
    expect(seqs.length).toBeLessThan(frames);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    await reader.return(undefined);
  });

  it('are not delivered when the stream is not one the extension declared, or not open', async () => {
    const { live, follow } = await watching();
    const reader = await follow(['other.stream', 'camera.side']);

    expect(liveRefusalOf(() => live().frames('other.stream')).failure).toBe('undeclared');
    // Declared, never opened: it yields nothing, and the one that was opened is what arrives.
    live().frames(MAIN).push(framePush());
    live().frames('camera.side').push(framePush());

    const next = await reader.next();

    expect(next.done === false && next.value.header.stream).toBe('camera.side');
    await reader.return(undefined);
  });
});

describe('a frame an extension pushes that the host refuses or drops', () => {
  it.each([
    [
      'a png declared as jpeg',
      { ...framePush(), mediaType: 'image/jpeg' as const },
      'media_mismatch',
    ],
    ['a frame over 2 MiB', withSize(MAX_LIVE_FRAME_BYTES + 1), 'too_large'],
    [
      'html declared as png',
      { ...framePush(), bytes: new TextEncoder().encode('<html>') },
      'media_mismatch',
    ],
  ])('refuses %s, and the subscriber gets nothing of it', async (_name, push, problem) => {
    const { live, follow } = await watching();
    const reader = await follow([MAIN]);
    const stream = live().frames(MAIN);

    expect(liveRefusalOf(() => stream.push(push)).problem).toBe(problem);
    stream.push(framePush());

    const next = await reader.next();

    // The refused frame took no sequence number: the first frame the subscriber sees is the good one.
    expect(next.done === false && next.value.header.seq).toBe(0);
    await reader.return(undefined);
  });

  it('drops the frames past 30 in a second and counts them, and the subscriber never sees more than 30', async () => {
    const { live, follow } = await watching();
    const reader = await follow([MAIN]);
    const stream = live().frames(MAIN);
    const results = Array.from({ length: 40 }, () => stream.push(framePush()));

    expect(results.filter((result) => result === 'sent')).toHaveLength(30);
    expect(stream.dropped()).toBe(10);

    const seqs = await seqsUntil({ reader, last: 29 });

    expect(seqs.at(-1)).toBe(29);
    expect(Math.max(...seqs)).toBeLessThan(30);
    await reader.return(undefined);
  });
});

describe('a subscriber that leaves', () => {
  it('frees its slot, so the conversation serves as many as before', async () => {
    const { follow } = await watching();
    const controllers = Array.from({ length: 16 }, () => new AbortController());

    for (const controller of controllers) await follow([MAIN], controller.signal);

    await expect(follow([MAIN])).rejects.toMatchObject({ code: 'too_many_subscriptions' });
    controllers[0]?.abort();

    const reader = await followWhenFree(() => follow([MAIN]));

    await reader.return(undefined);

    for (const controller of controllers) controller.abort();
  });

  it('ends the stream of everyone when the conversation closes', async () => {
    const { world, id, follow } = await watching();
    const reader = await follow([MAIN]);
    const reading = reader.next();

    await world.client.send('closeConversation', { id });

    expect(await reading).toEqual({ done: true, value: undefined });
  });
});

describe('the route itself', () => {
  const live = (params: { world: Awaited<ReturnType<typeof watching>>['world']; body: object }) =>
    params.world.api.app.request(`/conversations/${params.world.id}/live`, {
      method: 'QUERY',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify(params.body),
    });

  it('answers a request with the token as a binary stream that is never rendered, cached or sniffed', async () => {
    const { world } = await watching();
    const response = await live({ world, body: { streams: [MAIN] } });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    await response.body?.cancel();
  });

  it.each([
    ['no stream', { streams: [] }],
    ['five streams', { streams: ['a.1', 'a.2', 'a.3', 'a.4', 'a.5'] }],
    ['a stream named twice', { streams: [MAIN, MAIN] }],
    ['a name that is not namespaced', { streams: ['camera'] }],
    ['a field of its own', { streams: [MAIN], extra: true }],
  ])('refuses %s as bad_request before any stream opens', async (_name, body) => {
    const { world } = await watching();
    const response = await live({ world, body });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'bad_request' } });
  });

  it('refuses a request without the token, and an unknown conversation as not_found', async () => {
    const { world, follow } = await watching();
    const bare = await world.api.app.request(`/conversations/${world.id}/live`, {
      method: 'QUERY',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ streams: [MAIN] }),
    });

    expect(bare.status).toBe(401);

    const unknown = await world.api.app.request(
      '/conversations/00000000-0000-4000-8000-000000000000/live',
      {
        method: 'QUERY',
        headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ streams: [MAIN] }),
      },
    );

    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ error: { code: 'not_found' } });
    await expect(follow([MAIN])).resolves.toBeDefined();
  });
});

/** The conversation's hub, to read how much it holds for its followers. */
function hubOf(world: Awaited<ReturnType<typeof watching>>['world']) {
  return {
    hub: world.conversations.get(conversationIdSchema.parse(world.id)).harness.live,
  };
}
