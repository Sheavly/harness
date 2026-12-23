import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import type { FollowedFrame } from '@sheavly/client/live/live.types';
import type { ExtensionLiveFrame } from '@sheavly/extension/live/live.types';
import { framePush } from '@sheavly/extension/testing/live-world.fake';
import { MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import { until } from '@sheavly/testing/wait/until.fake';
import { watchingCamera } from '../../testing/camera-watching.fake.js';
import { useServedExtensions } from '../../testing/served-extensions.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';
import { liveFramesResponse } from '../live-stream.helper.js';

// What a hostile or broken frame must never do to a follower, through the real routes: end the
// streams of the others, and what leaving without a word (a socket destroyed, no abort) must free.

const served = useServedExtensions();
const MAIN = 'camera.main';

/** The camera conversation, with `follow` bound to the one stream these tests use. */
async function watching() {
  const { follow, ...rest } = await watchingCamera(served);

  return { ...rest, follow: (signal?: AbortSignal) => follow([MAIN], signal) };
}

/** The `live.frame_skipped` entries among what the backend logged. */
function skippedLines(entries: readonly unknown[]): unknown[] {
  return entries.filter((entry) => JSON.stringify(entry).includes('live.frame_skipped'));
}

/** A frame the host would never hand over: over the cap, as a defect upstream would make one. */
function oversizedFrame(seq: number): ExtensionLiveFrame {
  return {
    stream: MAIN,
    seq,
    mediaType: 'image/png',
    width: 2,
    height: 2,
    at: 1,
    bytes: new Uint8Array(MAX_LIVE_FRAME_BYTES + 1),
  };
}

describe('a frame that cannot be written', () => {
  it('is skipped and reported, and no follower of the stream is ended', async () => {
    const { world, id, live, follow } = await watching();
    const first = await follow();
    const second = await follow();
    const { sink } = world.conversations.get(id).harness.live;
    const stream = live().frames(MAIN);

    // The hub gets what the host never sends: a payload over the cap.
    sink.frame(oversizedFrame(0));
    // Until both writers have taken it: a newer frame would replace it in the slot unread.
    await until(() => skippedLines(world.entries).length >= 1);
    // Both followers met the frame; the second has had its turn once the slot is empty again.
    await new Promise((resolve) => setTimeout(resolve, 50));
    stream.push(framePush());

    const reached: FollowedFrame[] = [];

    for (const reader of [first, second]) {
      const next = await reader.next();

      expect(next.done).toBe(false);

      if (!next.done) reached.push(next.value);
    }

    expect(reached.map(({ header }) => header.stream)).toEqual([MAIN, MAIN]);
    // Told ONCE for the frame, not once for each of the two followers, with fixed fields only.
    const lines = skippedLines(world.entries);

    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines[0])).toContain('"seq":0');
    expect(JSON.stringify(lines[0])).not.toMatch(/RangeError|ZodError|at .*\.ts|stack/);
    await first.return(undefined);
    await second.return(undefined);
  });
});

describe('the body of the live answer', () => {
  /** An iterator that gives `frames` and records how it was left. */
  function recordingFrames(frames: ExtensionLiveFrame[]) {
    const state = { returned: 0 };
    const pending = [...frames];
    const iterator: AsyncIterableIterator<ExtensionLiveFrame> = {
      [Symbol.asyncIterator]: () => iterator,
      next: () => {
        const value = pending.shift();

        return Promise.resolve(value ? { done: false, value } : { done: true, value: undefined });
      },
      return: () => {
        state.returned += 1;

        return Promise.resolve({ done: true, value: undefined });
      },
    };

    return { iterator, state };
  }

  it('hands its follower back when the connection cancels it, with no abort signal at all', async () => {
    const { iterator, state } = recordingFrames([]);
    const response = liveFramesResponse({ frames: iterator, onSkipped: () => undefined });

    await response.body?.cancel();

    expect(state.returned).toBe(1);
  });

  it('skips a frame that fails to encode, tells onSkipped, and goes on to the next', async () => {
    const skipped: ExtensionLiveFrame[] = [];
    const { iterator } = recordingFrames([
      oversizedFrame(0),
      { ...oversizedFrame(1), bytes: new Uint8Array(16) },
    ]);
    const response = liveFramesResponse({
      frames: iterator,
      onSkipped: (frame) => skipped.push(frame),
    });
    const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = response.body?.getReader();
    const first = await reader?.read();

    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.seq).toBe(0);
    expect(first?.done).toBe(false);
    expect(first?.done === false && first.value.byteLength).toBeGreaterThan(16);
    await reader?.cancel();
  });
});

describe('a client that disconnects without a word', () => {
  /** Opens the live route on a raw socket, waits for the answer's headers, and returns the socket. */
  async function rawFollower(params: { url: string; id: string }): Promise<net.Socket> {
    const { port } = new URL(params.url);
    const body = JSON.stringify({ streams: [MAIN] });
    const socket = net.connect({ host: '127.0.0.1', port: Number(port) });

    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.once('data', () => resolve());
      socket.write(
        [
          `QUERY /conversations/${params.id}/live HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          `Authorization: Bearer ${TEST_TOKEN}`,
          'Content-Type: application/json',
          `Content-Length: ${String(Buffer.byteLength(body))}`,
          '',
          body,
        ].join('\r\n'),
      );
    });

    return socket;
  }

  it('gives its slot back when the socket is destroyed', async () => {
    const { world, id, follow } = await watching();
    const controllers = Array.from({ length: 15 }, () => new AbortController());

    for (const controller of controllers) await follow(controller.signal);

    const raw = await rawFollower({ url: world.url, id: world.id });

    // All 16 slots are taken: the next follower is refused.
    await expect(follow()).rejects.toBeInstanceOf(RefusedError);
    raw.destroy();

    let reader: AsyncGenerator<FollowedFrame> | undefined;

    for (let attempt = 0; attempt < 100 && reader === undefined; attempt += 1) {
      try {
        reader = await follow();
      } catch (caughtError) {
        if (!(caughtError instanceof RefusedError)) throw caughtError;

        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }

    expect(reader).toBeDefined();
    expect(id).toBeDefined();
    await reader?.return(undefined);

    for (const controller of controllers) controller.abort();
  });
});
