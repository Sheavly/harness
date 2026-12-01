import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { ChannelFailedError } from '../errors/client.errors.js';
import type { AttachedSource, HeardFrame } from './attach.types.js';
import { heardOf } from './attach.utils.js';

/**
 * Collects the frames of a subscription from the start (or a tail) until every channel's replay is
 * complete, which a channel's `replayed` marker says. The server sends the marker after the last
 * entry of the history and before anything the channel receives later, so an entry of a channel
 * before its marker is history and an entry after it is live for that channel. A channel that ended
 * has no more to replay either (a closed channel sends its marker before its `end`).
 *
 * The history of the channels is read at different moments inside one request, so an entry told
 * after its own channel's marker may be older (by `order`) than one replayed from another channel.
 * `replayed` therefore holds every entry that arrived before the LAST channel's marker, whichever
 * channel it is of, to be sorted together once every channel is complete; only frames that arrive
 * after that go straight to the live part. `held` holds the frames with no stamp to sort by (live
 * frames, ends) that arrived meanwhile, in arrival order. Within a channel, arrival order is its
 * stamp order; across channels the sort decides, so what is drawn near the seam is in `order`.
 */
export class ReplayCollector {
  readonly #waiting: Set<string>;
  readonly #replayed: AttachedSource[] = [];
  readonly #held: HeardFrame[] = [];

  constructor(channels: readonly string[]) {
    this.#waiting = new Set(channels);
  }

  /** Every channel's replay is complete. */
  get complete(): boolean {
    return this.#waiting.size === 0;
  }

  /** Every entry that arrived before the last marker, in the order they arrived (not sorted). */
  get replayed(): readonly AttachedSource[] {
    return this.#replayed;
  }

  /** The live frames and ends that arrived before the last marker, in arrival order. */
  get held(): readonly HeardFrame[] {
    return this.#held;
  }

  /**
   * Takes one frame in. Throws `ChannelFailedError` for a channel that ends `failed` while the
   * replay is incomplete, before or after its own marker: what was read is not all of it.
   */
  take(frame: SubscribeFrame): void {
    if (frame.type === 'replayed') {
      this.#waiting.delete(frame.channel);

      return;
    }

    const heard = heardOf(frame);

    if (heard === undefined) return;

    if (heard.kind === 'end') {
      if (heard.frame.reason === 'failed') {
        throw new ChannelFailedError({ channel: heard.frame.channel });
      }

      this.#waiting.delete(heard.frame.channel);
    }

    if (heard.kind === 'entry') {
      this.#replayed.push(heard.entry);

      return;
    }

    this.#held.push(heard);
  }
}
