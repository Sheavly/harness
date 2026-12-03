import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { PreChannelError } from '../../errors/pre-channel.errors.js';
import { ORDER_CEILING, ORDER_SLOT } from './pre-channel.constants.js';

/**
 * Stamps the `order` of one channel's entries so that every channel of the set shares one write
 * order, with no state but this: the stream's own `seq`.
 *
 * An entry made from the stream entry at `seq` gets `((seq * lanes) + lane) * ORDER_SLOT + index`.
 * `lane` is the channel's (the tree is 0 and each node 1 and up, in the order its id was minted) and
 * `index` counts the entries the channel stamps at that `seq` from 0. So two channels never stamp
 * the same number, an entry of a later `seq` is always after one of an earlier `seq` whatever
 * channel it is in, and within a `seq` the channels go in lane order (the tree first, then a
 * parent before the child it spawned). A channel's own stamps rise strictly: an entry that asks for
 * a `seq` older than the last one it stamped takes that one, and goes on counting.
 *
 * The numbers stay under `ORDER_CEILING`, half of the safe integers, so a conversation that
 * continues goes on past the highest stamp of every channel with room to spare. An entry that does
 * not fit (a channel that needs more than `ORDER_SLOT` at one `seq`, or a `seq` so late that the
 * number is past the ceiling) ends the channel with a `PreChannelError`.
 */
export class OrderStamper {
  readonly #lane: number;
  readonly #lanes: number;
  #seq = -1;
  #index = 0;

  constructor(params: { lane: number; lanes: number }) {
    this.#lane = params.lane;
    this.#lanes = params.lanes;
  }

  /** `entry` with its `order`, for the stream entry at `seq`. */
  stampAndAdvance(params: { entry: ChannelEntry; seq: number }): ChannelEntry {
    const { entry } = params;
    const seq = Math.max(params.seq, this.#seq);

    this.#index = seq === this.#seq ? this.#index + 1 : 0;
    this.#seq = seq;

    const order = (seq * this.#lanes + this.#lane) * ORDER_SLOT + this.#index;

    if (this.#index >= ORDER_SLOT || order > ORDER_CEILING) {
      throw new PreChannelError({ reason: 'order_overflow', channel: entry.channel });
    }

    return { ...entry, order };
  }
}
