import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { createClient } from '../client/client.helper.js';
import type { FollowedFrame } from './live.types.js';
import { readLiveFrames } from './live-frame-reader.helper.js';

/**
 * Follows the live frames of `streams` in conversation `id` (`QUERY /live`): the images an
 * extension pushes after this call, as `{ header, bytes }`, the newest one when this reader is
 * slow. Resolves once the server has accepted the request, so a refusal (`not_found`, `bad_request`,
 * `429` when the conversation serves as many live followers as it may) is thrown here as it is.
 *
 * The body is read as a stream and decoded frame by frame with every length bounded before it is
 * allocated (see `readLiveFrames`), so a hostile or broken server ends the generator with a
 * `LiveFrameError`, never with an unbounded buffer; a body that is not `application/octet-stream` is
 * an `AnswerError`. There is no reconnect: a frame that was missed is not stored anywhere, so the
 * caller opens the stream again when it still wants frames, and sees only what comes after.
 * The generator ends when the server ends the stream (the conversation closed), when `signal`
 * aborts, or when the caller stops reading (`return` or `throw`, a `break` or a throw out of a
 * `for await` among them, even before the first `next()`: they abort the request directly, since a
 * generator that never started runs no `finally`); a stream that is read to its end or left is
 * cancelled, so no connection stays open.
 * Whether the bytes are really the image their media type says is for whoever draws them to decide.
 */
export async function followFrames(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
  streams: string[];
  signal?: AbortSignal;
}): Promise<AsyncGenerator<FollowedFrame>> {
  const { client, id, streams, signal } = params;
  const leave = new AbortController();
  const reading = signal ? AbortSignal.any([signal, leave.signal]) : leave.signal;
  const body = await client.openFrames('streamLiveFrames', {
    id,
    body: { streams },
    signal: reading,
  });

  async function* frames(): AsyncGenerator<FollowedFrame> {
    try {
      yield* readLiveFrames({ body, asked: new Set(streams) });
    } catch (caughtError) {
      // An abort the caller asked for ends the stream; any other failure is theirs to see.
      if (!reading.aborted) throw caughtError;
    } finally {
      leave.abort();
    }
  }

  const inner = frames();

  // Not the bare generator: one that was never started runs no `finally` when it is returned, so
  // its `return` would leave the request open and the server's follower slot held. Leaving here
  // aborts the request whatever state the generator is in.
  const followed: AsyncGenerator<FollowedFrame> = {
    next: (...value) => inner.next(...value),
    return: async (value) => {
      leave.abort();

      return inner.return(value);
    },
    throw: async (error) => {
      leave.abort();

      return inner.throw(error);
    },
    [Symbol.asyncIterator]: () => followed,
    [Symbol.asyncDispose]: async () => {
      leave.abort();
      await inner.return(undefined);
    },
  };

  return followed;
}
