import type { UnreadableReason } from '../migration/migration.types.js';

/**
 * A stored channel could not be read as a log of the earlier form, so it cannot be transformed to
 * the item form: the caller leaves it as it is. `reason` says why and `index` which entry (0-based)
 * stopped it.
 */
export class ChannelUnreadableError extends Error {
  override name = 'ChannelUnreadableError';
  readonly reason: UnreadableReason;
  readonly channel: string;
  readonly index: number;

  constructor(params: { reason: UnreadableReason; channel: string; index: number }) {
    const { reason, channel, index } = params;

    super(`Channel ${channel} cannot be read at entry ${String(index)}: ${reason}`);
    this.reason = reason;
    this.channel = channel;
    this.index = index;
  }
}
