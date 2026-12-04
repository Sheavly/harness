import { digestOf } from './digest.helper.js';
import type { TextRead } from './worker-pool.types.js';

/**
 * The text form of a file through a shared reader: the file's SHA-256 is the cache key (computed off
 * the event loop), the reader reads it in a worker, and the three answers are told apart here once.
 * A text is the result. `retry` (busy, out of time or memory: nothing about the file) is
 * `retryLine`, a fixed text for the model, because the core shows an error as a bare name and the
 * model should know the file is there. A verdict on the file (`failure`) is the format's own error,
 * which `failWith` throws (it never returns), with a fixed message and nothing the file or a library
 * said. An abort rejects with its reason.
 */
export async function textThroughReader<Failure>(params: {
  reader: {
    read(params: {
      key: string;
      input: Uint8Array;
      signal: AbortSignal;
    }): Promise<TextRead<Failure>>;
  };
  bytes: Uint8Array;
  signal: AbortSignal;
  retryLine: string;
  failWith: (failure: Failure) => never;
}): Promise<string> {
  const { reader, bytes, signal, retryLine, failWith } = params;
  const read = await reader.read({ key: await digestOf(bytes), input: bytes, signal });

  if ('retry' in read) return retryLine;

  if ('failure' in read) return failWith(read.failure);

  return read.text;
}
