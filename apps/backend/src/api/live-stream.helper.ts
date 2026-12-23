import type { ExtensionLiveFrame } from '@sheavly/extension/live/live.types';
import type { LiveFrames } from '@sheavly/host/live/live.types';
import { LIVE_CONTENT_TYPE } from '@sheavly/protocol/live/live.constants';
import { encodeLiveFrame } from '@sheavly/protocol/live/live-frame.utils';
import { LIVE_STREAM_HEADERS } from './attachment.constants.js';

/**
 * The frame on the wire, or `undefined` after telling `onSkipped` which frame could not be
 * written. Only the frame is passed on, never the error: it can quote a stranger's header.
 */
function writtenFrame(params: {
  frame: ExtensionLiveFrame;
  onSkipped: (frame: ExtensionLiveFrame) => void;
}): Uint8Array | undefined {
  const { bytes, ...header } = params.frame;

  try {
    return encodeLiveFrame({ header, bytes });
  } catch (caughtError) {
    // The cause is a `RangeError` or a schema error: the frame is dropped and told, nothing is sent.
    if (!(caughtError instanceof Error)) throw caughtError;

    params.onSkipped(params.frame);

    return undefined;
  }
}

/**
 * The answer of the live route: `frames` as length-prefixed binary frames (`encodeLiveFrame`, the
 * one writer of the format, which refuses a header or payload over its cap), as `application/octet-stream`.
 *
 * BACKPRESSURE: the body is pulled, never pushed. Its queue holds nothing (`highWaterMark` 0), so a
 * frame is taken from the follower only when the connection asks for the next chunk, which the
 * server does once the socket has drained what it wrote. While the reader does not drain, nothing is
 * taken: the follower (`LiveFramesHub`) keeps replacing the one newest unread frame of each stream,
 * so a stalled reader costs a frame per stream and never a queue. Leaving ends the follower: the
 * body's `cancel`, which the server calls when the client goes away, hands its slot back, and so
 * does the request's abort, which the follower was given. A quiet stream carries no byte: the wire
 * has no heartbeat, so a dead peer is noticed by the transport, not here.
 */
export function liveFramesResponse(params: {
  frames: LiveFrames;
  /** Told of a frame that could not be written, by each follower that met it: the frame is skipped and the stream goes on. */
  onSkipped: (frame: ExtensionLiveFrame) => void;
}): Response {
  const { frames, onSkipped } = params;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          // A frame that fails to encode is skipped, never an error of the body: the body is this
          // follower's connection, and one bad frame must not end it (nor, through a shared slot,
          // any other follower's).
          for (;;) {
            const next = await frames.next();

            if (next.done) {
              controller.close();

              return;
            }

            const written = writtenFrame({ frame: next.value, onSkipped });

            if (written !== undefined) {
              controller.enqueue(written);

              return;
            }
          }
        } catch (caughtError) {
          // A failure of the follower itself ends the body, so nothing would hand its slot back.
          await frames.return?.();

          throw caughtError;
        }
      },
      async cancel() {
        await frames.return?.();
      },
    },
    { highWaterMark: 0 },
  );

  return new Response(body, {
    headers: { 'Content-Type': LIVE_CONTENT_TYPE, ...LIVE_STREAM_HEADERS },
  });
}
