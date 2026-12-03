import type { FailureProblem } from '../migration/pre-channel/pre-channel.types.js';

/**
 * Building the channels of a conversation stored before the channel layout failed, so the set must
 * not be created: the store refuses a set whose iterable throws, and creates nothing. `reason` is
 * the problem that made the channels wrong, and `channel` the channel it was found in, a node's id
 * (never a title, a prompt, a path or any stored text: the message names the reason only). A
 * source that could not be read passes the store's own error on as `cause`, which a caller must
 * not show a user: it may name a file.
 */
export class PreChannelError extends Error {
  override name = 'PreChannelError';
  readonly reason: FailureProblem;
  /** The channel the failure was found in, when it was found in one: `tree` or a node's id. */
  readonly channel?: string;

  constructor(params: { reason: FailureProblem; channel?: string; cause?: unknown }) {
    super(
      `Channels of a conversation stored before the channel layout cannot be built: ${params.reason}`,
      params.cause === undefined ? undefined : { cause: params.cause },
    );
    this.reason = params.reason;
    if (params.channel !== undefined) this.channel = params.channel;
  }
}
