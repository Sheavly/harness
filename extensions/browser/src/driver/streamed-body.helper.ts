import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { Transform } from 'node:stream';
import type { Readable } from 'node:stream';
import { now } from '@sheavly/core/clock/clock.helper';
import { StreamLimitError, StreamRefusedError } from './driver.errors.js';
import { PROXY_DROPPED_RESPONSE_HEADERS, STREAM_WINDOW_MS } from './stream.constants.js';

/**
 * The decoder for the coding of a response, or none when it has none, or null for a coding the
 * proxy cannot decode (more than one, or one it does not know), which refuses the response: it
 * could not be counted, so it could not be bounded.
 */
function decoderFor(coding: string | string[] | undefined): Transform | null | 'none' {
  const value = (Array.isArray(coding) ? coding.join(',') : (coding ?? '')).trim().toLowerCase();

  if (value === '' || value === 'identity') {
    return 'none';
  }

  if (value === 'gzip' || value === 'x-gzip') {
    return createGunzip();
  }

  if (value === 'deflate') {
    return createInflate();
  }

  return value === 'br' ? createBrotliDecompress() : null;
}

/**
 * A transform that counts what passes against a limit per window: more than `maxBytes` in one
 * window of `STREAM_WINDOW_MS` fails the stream with a `StreamLimitError`, however slowly it was
 * sent, so a flood is cut and nothing is buffered beyond what the next step takes (a transform
 * takes the next chunk only when the last has been handed on).
 */
function windowedLimit(maxBytes: number): Transform {
  let windowStart = now();
  let counted = 0;

  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      const at = now();

      if (at - windowStart >= STREAM_WINDOW_MS) {
        windowStart = at;
        counted = 0;
      }

      counted += chunk.byteLength;
      done(counted > maxBytes ? new StreamLimitError() : null, chunk);
    },
  });
}

/**
 * The headers of a response as the browser is given them: the connection's own go, and the ones
 * that describe the bytes as they came (length and coding) go when the proxy decoded them.
 */
export function responseHeaders(params: {
  headers: Record<string, string | string[]>;
  decoded: boolean;
}): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries(params.headers).filter(([name]) => {
      const lower = name.toLowerCase();

      if (PROXY_DROPPED_RESPONSE_HEADERS.includes(lower)) {
        return false;
      }

      return !(params.decoded && (lower === 'content-encoding' || lower === 'content-length'));
    }),
  );
}

/** What a body is read through: the decoder it needs, if any, then the counting. */
export function bodySteps(params: {
  body: Readable;
  coding: string | string[] | undefined;
  maxBytes: number;
}): { steps: Transform[]; decoded: boolean } {
  const decoder = decoderFor(params.coding);

  if (decoder === null) {
    params.body.destroy();

    throw new StreamRefusedError();
  }

  const decoded = decoder !== 'none';

  return { steps: [...(decoded ? [decoder] : []), windowedLimit(params.maxBytes)], decoded };
}
