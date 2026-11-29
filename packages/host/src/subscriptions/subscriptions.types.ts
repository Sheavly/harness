import type { OutputReader, StoredChunk } from '@sheavly/core/output/output.types';
import type { ChannelEntry, ChannelLog } from '@sheavly/core/store/store.types';
import type { ChannelEvent } from '@sheavly/runtime/nodes/nodes.types';
import type { CursorKind } from '@sheavly/protocol/channel/channel.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { OutputRef } from '@sheavly/protocol/output/output.types';
import type {
  ChannelName,
  ConversationSnapshot,
  SubscribeFrame,
} from '@sheavly/protocol/subscription/subscription.types';
import type { OutputTail } from './output-tail.service.js';

/** A channel of a request that exists in its conversation, with where to start in it. */
export type ResolvedChannel = {
  channel: ChannelName;
  from: string;
  log: ChannelLog;
  /** What its cursors count, read from its first entry. */
  kind: CursorKind;
  /** For a command's or a service's channel that kept its output: the log the output is read from. */
  output?: OutputRef | undefined;
};

/** Why a channel's output can go no further for a subscription. */
export type TailEnd = 'cut_off' | 'failed';

/**
 * Where the complete output of a conversation's commands comes from: the store that holds it, and
 * the capture of a running one, to be told each chunk as it is stored (`TaskRegistry.followOutput`).
 */
export type OutputSource = {
  reader: OutputReader;
  follow: (params: {
    nodeId: NodeId;
    listener: (chunk: StoredChunk) => void;
  }) => (() => void) | undefined;
};

/** What reading one channel's log gives a subscription, once. */
export type Selection = {
  /** The entries to send first, oldest first: what the position asked for. */
  entries: ChannelEntry[];
  /** How many entries the log held when it was read: the place the next one has (`ordinal`). */
  count: number;
  /**
   * Where the log stood and how it ended: the cursor and type of the newest entry it held, and not
   * the entry, which can be large and is not counted against the pool.
   */
  newest: Pick<ChannelEntry, 'cursor' | 'type'>;
  /** The bytes of the conversation's pool the entries hold, until they are queued as frames. */
  held: number;
  /**
   * For `from: snapshot` on a channel of the conversation itself: its view as it stands, sent
   * before anything else. It is held in memory by the writer and counts against the pool once
   * queued, not as a read of stored history, so it is not bound by the request's history budget;
   * `entries` is then empty and `count` is the place after the entry it covers up to.
   */
  snapshot?: ConversationSnapshot;
  /**
   * For a channel with output: the byte offset the history read ended at, where the live output
   * joins it. `count` is then the stored entries (`opened`, and `closed` once it has ended), not
   * the output, which is made from the output store.
   */
  outputEnd?: number;
};

/** A frame waiting for the consumer, and the channel it belongs to. */
export type QueuedFrame = {
  frame: SubscribeFrame;
  channel: string;
  /** Told by the writer after the subscription opened, not read from the store. */
  live: boolean;
  /** What it counts against the conversation's held bytes: its JSON, none for a control frame. */
  bytes: number;
};

/** What a subscription holds for one of its channels. */
export type ChannelState = {
  /** Stops the writer telling this subscription of the channel. */
  stop: () => void;
  /** What the writer told while the store was being read, until it is joined with it. */
  early: ChannelEvent[] | undefined;
  /** The JSON bytes of the stored entries `early` holds. */
  earlyBytes: number;
  /**
   * The writer told more than a subscription holds while the store was read, in frames or in bytes
   * (`MAX_EARLY_BYTES`): cut off when joined.
   */
  overflowed: boolean;
  /** The place of the first entry the read did not hold: told entries before it are repeats. */
  acceptFrom: number;
  /** The channel ended for this subscription: no more frames of it. */
  ended: boolean;
  /** The cursor of the last frame of the channel the consumer took. */
  delivered: string | undefined;
  /** For a channel with output: its live part, which the capture tells. */
  tail?: OutputTail | undefined;
};
