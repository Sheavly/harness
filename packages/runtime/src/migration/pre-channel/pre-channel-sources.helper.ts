import { PreChannelError } from '../../errors/pre-channel.errors.js';
import type { FailureProblem } from './pre-channel.types.js';

/**
 * The entries of a source the builders read, one at a time. The readers reject on an entry the
 * builders use and cannot read (one they have no use for is skipped before it gets here), so a
 * source that fails is a stored conversation the set cannot be built from: that ends the read with
 * a `PreChannelError` naming what could not be read (`reason`). The store's own error is its
 * `cause`, which may name a file and a line: the message never does.
 */
export async function* readSource<T>(params: {
  open: () => AsyncIterable<T>;
  reason: Extract<FailureProblem, 'stream_unreadable' | 'history_unreadable'>;
  channel?: string;
}): AsyncGenerator<T> {
  const { open, reason, channel } = params;

  try {
    yield* open();
  } catch (caughtError) {
    throw new PreChannelError({
      reason,
      cause: caughtError,
      ...(channel !== undefined && { channel }),
    });
  }
}
