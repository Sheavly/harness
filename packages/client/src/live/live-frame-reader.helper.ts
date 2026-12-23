import {
  LIVE_LENGTH_PREFIX_BYTES,
  MAX_LIVE_FRAME_BYTES,
  MAX_LIVE_HEADER_BYTES,
} from '@sheavly/protocol/live/live.constants';
import type { LiveFrameHeader } from '@sheavly/protocol/live/live.types';
import { liveFrameHeaderSchema } from '@sheavly/protocol/live/live.validator';
import { LiveFrameError } from '../errors/client.errors.js';
import type { FollowedFrame } from './live.types.js';

/** What is read from a body: exact numbers of bytes, with the rest of the last chunk kept for the next read. */
type BodyBytes = {
  /** Exactly `count` bytes, `undefined` when the body ended before the first one, or throws `truncated`. */
  readExactly(count: number): Promise<Uint8Array | undefined>;
  /** Stops reading and lets the body go. */
  release(): Promise<void>;
};

/**
 * A source of exact reads over `body`. `count` is checked by the caller before it is asked for, so
 * the buffer it allocates is never larger than a cap; a chunk is held only until it is used up.
 */
function sourceOf(body: ReadableStream<Uint8Array>): BodyBytes {
  const reader = body.getReader();
  let rest: Uint8Array = new Uint8Array(0);
  // A body that ended or failed has nothing left to cancel; cancelling one that failed would
  // reject with the failure that was already thrown.
  let over = false;

  /** The next chunk of the body, empty when it has ended. */
  async function nextChunk(): Promise<Uint8Array> {
    try {
      const chunk = await reader.read();

      if (chunk.done) over = true;

      return chunk.done ? new Uint8Array(0) : chunk.value;
    } catch (caughtError) {
      over = true;

      throw caughtError;
    }
  }

  return {
    async readExactly(count) {
      const out = new Uint8Array(count);
      let filled = 0;

      while (filled < count) {
        if (rest.byteLength === 0) rest = await nextChunk();

        if (rest.byteLength === 0 && over) {
          if (filled === 0) return undefined;

          throw new LiveFrameError({ reason: 'truncated' });
        }

        const taken = Math.min(rest.byteLength, count - filled);

        out.set(rest.subarray(0, taken), filled);
        rest = rest.subarray(taken);
        filled += taken;
      }

      return out;
    },
    async release() {
      if (!over) await reader.cancel();
    },
  };
}

/** A length prefix (big-endian) that must be from 1 to `max`: refused before anything is allocated for it. */
async function readLength(params: {
  source: BodyBytes;
  max: number;
  reason: 'header_length' | 'payload_length';
  /** Whether the body may end here without error: only before a frame's first byte. */
  mayEnd: boolean;
}): Promise<number | undefined> {
  const { source, max, reason, mayEnd } = params;
  const prefix = await source.readExactly(LIVE_LENGTH_PREFIX_BYTES);

  if (prefix === undefined) {
    if (mayEnd) return undefined;

    throw new LiveFrameError({ reason: 'truncated' });
  }

  const length = new DataView(prefix.buffer).getUint32(0, false);

  if (length < 1 || length > max) throw new LiveFrameError({ reason });

  return length;
}

/** The header in `bytes`: strict UTF-8 JSON that is a frame header of a stream that was asked for. */
function parsedHeader(params: { bytes: Uint8Array; asked: ReadonlySet<string> }): LiveFrameHeader {
  let json: unknown;

  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(params.bytes));
  } catch (caughtError) {
    throw new LiveFrameError({ reason: 'header_not_json', cause: caughtError });
  }

  const parsed = liveFrameHeaderSchema.safeParse(json);

  if (!parsed.success) throw new LiveFrameError({ reason: 'header_invalid', cause: parsed.error });

  if (!params.asked.has(parsed.data.stream)) {
    throw new LiveFrameError({ reason: 'unexpected_stream' });
  }

  return parsed.data;
}

/** One frame, or `undefined` when the body ended cleanly before it: every length is checked before its read. */
async function readFrame(params: {
  source: BodyBytes;
  asked: ReadonlySet<string>;
}): Promise<FollowedFrame | undefined> {
  const { source, asked } = params;
  const headerLength = await readLength({
    source,
    max: MAX_LIVE_HEADER_BYTES,
    reason: 'header_length',
    mayEnd: true,
  });

  if (headerLength === undefined) return undefined;

  const headerBytes = await source.readExactly(headerLength);

  if (headerBytes === undefined) throw new LiveFrameError({ reason: 'truncated' });

  const header = parsedHeader({ bytes: headerBytes, asked });
  const payloadLength = await readLength({
    source,
    max: MAX_LIVE_FRAME_BYTES,
    reason: 'payload_length',
    mayEnd: false,
  });
  const bytes = payloadLength === undefined ? undefined : await source.readExactly(payloadLength);

  if (bytes === undefined) throw new LiveFrameError({ reason: 'truncated' });

  return { header, bytes };
}

/**
 * The frames of a live body, decoded as they come, until it ends at a frame boundary. Throws a
 * `LiveFrameError` for anything the wire format does not allow: a length of zero or over its cap
 * (header 1,024 bytes, payload 2 MiB: checked before anything is allocated), a body that ends
 * inside a frame, a header that is not JSON or not a header, a frame of a stream that was not in
 * `asked` and a `seq` that does not rise within its stream. It holds one frame at a time, so a
 * reader that is slow is held back by the body, never buffered for. The body is released when the
 * generator ends, however it ends.
 */
export async function* readLiveFrames(params: {
  body: ReadableStream<Uint8Array>;
  asked: ReadonlySet<string>;
}): AsyncGenerator<FollowedFrame> {
  const source = sourceOf(params.body);
  const lastSeq = new Map<string, number>();

  try {
    for (;;) {
      const frame = await readFrame({ source, asked: params.asked });

      if (frame === undefined) return;

      const { stream, seq } = frame.header;

      if (seq <= (lastSeq.get(stream) ?? -1)) {
        throw new LiveFrameError({ reason: 'out_of_order' });
      }

      lastSeq.set(stream, seq);

      yield frame;
    }
  } finally {
    await source.release();
  }
}
