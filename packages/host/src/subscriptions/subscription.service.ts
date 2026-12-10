import type { ConversationChannels } from '@sheavly/runtime/nodes/conversation-channels.service';
import type { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { ChannelEvent } from '@sheavly/runtime/nodes/nodes.types';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type {
  ChannelEndFrame,
  ChannelName,
  SubscribeFrame,
} from '@sheavly/protocol/subscription/subscription.types';
import { keepEarlyEvent } from './early-events.helper.js';
import { FrameQueue } from './frame-queue.service.js';
import type { HeldBytes } from './held-bytes.service.js';
import { isWritten, selectHistory } from './history-selection.helper.js';
import { entryAfterOutput } from './closed-output.helper.js';
import { OutputTail } from './output-tail.service.js';
import { tooMuchHeld } from './subscription-read.helper.js';
import {
  bytesOfFrame,
  cursorOfFrame,
  endFrame,
  entryFrame,
  headFrame,
  liveFrame,
  replayedFrame,
} from './subscription-frames.utils.js';
import { MAX_QUEUED_FRAMES, OUTPUT_BATCH_MS } from './subscriptions.constants.js';
import type {
  ChannelState,
  OutputSource,
  ResolvedChannel,
  Selection,
  TailEnd,
} from './subscriptions.types.js';

/**
 * One subscribe request being served: the stored history of each of its channels, then what the
 * writer stores from then on, as frames in the order a client reads them. It follows each channel
 * before it reads the store, so nothing written in between is missed, and the place each told entry
 * has in its log (`ordinal`) drops the ones the read already held, so none is sent twice.
 *
 * A channel ends on its own (`end`): its `closed` entry was sent (`completed`), the consumer did
 * not keep up, or held more than the conversation may (`cut_off`, and only that channel stops: its
 * client resumes from the cursor in the frame), or nothing more will be written to it (`failed`: its
 * storage failed, or no writer has it). The frames end when every channel has. `close` stops it at
 * any time, and must be called when the consumer is done, whether it read the frames or not.
 *
 * The frames it holds for its consumer count against `pool`, the bytes all of a conversation's
 * subscriptions may hold: history that does not fit refuses the subscription, and live frames that
 * do not fit cut their channel off. A frame is given back when it is read, and all that waits when
 * the subscription closes.
 */
export class Subscription {
  readonly #writer: NodeChannelWriter | undefined;
  readonly #conversation: ConversationChannels | undefined;
  readonly #output: OutputSource | undefined;
  readonly #pool: HeldBytes;
  readonly #queue = new FrameQueue();
  readonly #states = new Map<string, ChannelState>();
  readonly #onClose: () => void;
  /** What the reads of history hold of the pool, until their entries are queued as frames. */
  #readHeld = 0;
  #closed = false;

  constructor(params: {
    writer: NodeChannelWriter | undefined;
    conversation?: ConversationChannels | undefined;
    output?: OutputSource | undefined;
    pool: HeldBytes;
    onClose: () => void;
  }) {
    this.#writer = params.writer;
    this.#conversation = params.conversation;
    this.#output = params.output;
    this.#pool = params.pool;
    this.#onClose = params.onClose;
  }

  /**
   * Opens a subscription to `channels`, whose positions were checked, reading their stored history
   * against `budget` (the request's whole read) and holding it against `pool`. An aborted `signal`
   * stops the read. Rejects with what the read rejects with, or `too_many_subscriptions` when the
   * history does not fit in `pool`, and has then released everything it held.
   */
  static async open(params: {
    writer: NodeChannelWriter | undefined;
    /** The conversation's own channels, which a channel of the conversation is followed through. */
    conversation?: ConversationChannels | undefined;
    /** Where a command's complete output is read and followed, for a channel that kept it. */
    output?: OutputSource | undefined;
    channels: readonly ResolvedChannel[];
    budget: { left: number };
    pool: HeldBytes;
    signal?: AbortSignal | undefined;
    onClose: () => void;
  }): Promise<Subscription> {
    const subscription = new Subscription(params);

    try {
      await subscription.#start(params);
    } catch (caughtError) {
      subscription.close();
      throw caughtError;
    }

    return subscription;
  }

  /** The frames, until every channel has ended or `close` is called. */
  async *frames(): AsyncGenerator<SubscribeFrame> {
    try {
      while (!this.#closed) {
        const frame = this.#take();

        if (frame) {
          yield frame;
          continue;
        }

        if ([...this.#states.values()].every((state) => state.ended)) return;

        await this.#queue.wait();
      }
    } finally {
      this.close();
    }
  }

  /** The next frame, noting the cursor it brings its channel to: where a cut-off one resumes. */
  #take(): SubscribeFrame | undefined {
    const item = this.#queue.shift();

    if (!item) return undefined;

    const state = this.#states.get(item.channel);
    const cursor = cursorOfFrame(item.frame);

    this.#pool.give(item.bytes);

    if (state && cursor !== undefined) state.delivered = cursor;

    return item.frame;
  }

  /** Stops following every channel and gives back what the subscription held. Safe to repeat. */
  close(): void {
    if (this.#closed) return;

    this.#closed = true;

    for (const state of this.#states.values()) state.stop();

    this.#pool.give(this.#queue.clear() + this.#readHeld);
    this.#readHeld = 0;
    this.#queue.notify();
    this.#onClose();
  }

  async #start(params: {
    channels: readonly ResolvedChannel[];
    budget: { left: number };
    signal?: AbortSignal | undefined;
  }): Promise<void> {
    const { channels, budget, signal } = params;
    const selections = new Map<string, Selection>();

    // Following comes first: an entry stored while the store is read is told, and is joined after.
    for (const resolved of channels) this.#follow(resolved);

    for (const resolved of channels) {
      const selection = await selectHistory({
        resolved,
        conversation: this.#conversation,
        output: this.#output,
        budget,
        pool: this.#pool,
        signal,
      });

      this.#readHeld += selection.held;
      selections.set(resolved.channel, selection);
    }

    for (const resolved of channels) {
      const selection = selections.get(resolved.channel);

      if (selection) this.#join({ resolved, selection });
    }
  }

  #follow(resolved: ResolvedChannel): void {
    const { channel } = resolved;
    const listener = (event: ChannelEvent) => this.#hear({ channel, event });
    const stopEntries =
      (isConversationChannel(channel)
        ? this.#conversation?.get(channel)?.follow(listener)
        : this.#writer?.follow({ channel, listener })) ?? (() => undefined);
    const tail = this.#tailOf(resolved);
    const stopOutput = tail && this.#followOutput({ channel, tail });

    this.#states.set(channel, {
      stop: () => {
        stopEntries();
        stopOutput?.();
        tail?.stop();
      },
      early: [],
      earlyBytes: 0,
      overflowed: false,
      acceptFrom: 0,
      ended: false,
      delivered: undefined,
      tail,
    });
  }

  /** The live output of a channel that kept it, which ends the channel when it can go no further. */
  #tailOf(resolved: ResolvedChannel): OutputTail | undefined {
    if (!resolved.output || !this.#output) return undefined;

    const { channel } = resolved;

    return new OutputTail({
      channel,
      delayMs: OUTPUT_BATCH_MS,
      emit: (entry) => this.#emitOutput({ channel, entry }),
      onEnd: (reason) => this.#end({ channel, reason }),
    });
  }

  /** Follows the capture of the command `channel` is, if it still runs; the tail hears each chunk. */
  #followOutput(params: { channel: ChannelName; tail: OutputTail }): (() => void) | undefined {
    return this.#output?.follow({
      nodeId: nodeIdSchema.parse(params.channel),
      listener: (chunk) => params.tail.hear(chunk),
    });
  }

  /** Queues an output entry as a live frame: nothing if it did, or why the channel must end. */
  #emitOutput(params: { channel: ChannelName; entry: ChannelEntry }): TailEnd | undefined {
    const frame = entryFrame(params.entry);

    if (!frame) return 'failed';

    return this.#enqueueLive({ channel: params.channel, frame }) ? undefined : 'cut_off';
  }

  /** Puts one channel's history on the queue, then what was told while it was read. */
  #join(params: { resolved: ResolvedChannel; selection: Selection }): void {
    const { resolved, selection } = params;
    const { channel } = resolved;
    const state = this.#states.get(channel);

    // The entries become frames, which are charged as they are queued: the read's hold ends here.
    this.#pool.give(selection.held);
    this.#readHeld -= selection.held;

    if (!state) return;

    state.acceptFrom = selection.count;

    if (!this.#queueHistory({ resolved, selection })) return;

    if (selection.newest.type === 'closed') {
      this.#end({ channel, reason: 'completed' });

      return;
    }

    // The output that was stored while the history was read joins it by offset, before the writer's
    // own `closed` event, which follows all of it.
    state.tail?.join(selection.outputEnd ?? 0);

    if (state.ended) return;

    // Taken here, in the same step that stops keeping what is told: it is what makes the snapshot
    // hold everything told while the history was read, and nothing told after it is missing.
    this.#tellOpenItems(resolved);

    // An ended channel takes nothing more: `#hear` and `#end` ignore it, so what follows is safe.
    const early = state.early ?? [];

    state.early = undefined;

    if (state.overflowed) {
      this.#end({ channel, reason: 'cut_off' });

      return;
    }

    for (const event of early) this.#hear({ channel, event });

    // Nothing will be written to a channel its writer does not have: waiting would be for good.
    if (
      !state.ended &&
      !isWritten({ channel, writer: this.#writer, conversation: this.#conversation })
    ) {
      this.#end({ channel, reason: 'failed' });
    }
  }

  /**
   * Queues what the read holds of a channel: its head for `now`, the tree's view, the entries,
   * and for a position that replays them the frame that says where the replay ended.
   * False when an entry is not one the contract knows, which ended the channel as failed. Throws
   * when the history does not fit in the pool: history is not cut, the request is refused.
   */
  #queueHistory(params: { resolved: ResolvedChannel; selection: Selection }): boolean {
    const { resolved, selection } = params;
    const { channel, from } = resolved;

    if (from === 'now') {
      const frame = headFrame({ channel, cursor: selection.newest.cursor });

      this.#enqueue({ channel, frame, live: false });
    }

    // The tree as it stands comes first; the entries after its cursor are the live ones below.
    if (selection.snapshot && !this.#enqueue({ channel, frame: selection.snapshot, live: false })) {
      throw tooMuchHeld();
    }

    for (const entry of selection.entries) {
      const frame = entryFrame(entry);

      if (!frame) {
        this.#end({ channel, reason: 'failed' });

        return false;
      }

      if (!this.#enqueue({ channel, frame, live: false })) throw tooMuchHeld();
    }

    // Queued in the same step as the history and before anything told meanwhile is drained: what
    // follows it for this channel is live, and none of it was in the history.
    if (from !== 'now' && from !== 'snapshot') {
      const frame = replayedFrame({ channel, cursor: selection.entries.at(-1)?.cursor });

      // Refused like an entry: a marker dropped silently would leave its client waiting for the end.
      if (!this.#enqueue({ channel, frame, live: false })) throw tooMuchHeld();
    }

    return true;
  }

  /** What the writer told about `channel`. Never throws: it runs inside the writer's own call. */
  #hear(params: { channel: ChannelName; event: ChannelEvent }): void {
    const { channel, event } = params;
    const state = this.#states.get(channel);

    if (!state || state.ended || this.#closed) return;

    if (state.early !== undefined) {
      keepEarlyEvent({ state, early: state.early, event });

      return;
    }

    // `stopped`: the conversation closed with the channel open and whole, so the end is completed
    // and carries the cursor of the newest frame delivered, which a client resumes after when the
    // conversation is reopened.
    if (event.type === 'failed' || event.type === 'stopped') {
      this.#end({ channel, reason: event.type === 'failed' ? 'failed' : 'completed' });

      return;
    }

    if (event.type === 'live') {
      this.#sendLive({ channel, event: event.event });

      return;
    }

    if (event.ordinal < state.acceptFrom) return;

    const entry = entryAfterOutput({ state, entry: event.entry });

    // Sending what waited can end the channel (the consumer is too slow for it).
    if (state.ended) return;

    const frame = entryFrame(entry);

    if (!frame) {
      this.#end({ channel, reason: 'failed' });
    } else if (!this.#enqueueLive({ channel, frame })) {
      this.#end({ channel, reason: 'cut_off' });
    } else if (frame.type === 'closed') {
      this.#end({ channel, reason: 'completed' });
    }
  }

  /** Queues what an item says as a live frame; a frame the contract refuses ends the channel as failed. */
  #sendLive(params: { channel: ChannelName; event: ItemEvent }): void {
    const { channel, event } = params;
    const frame = liveFrame({ channel, event });

    if (!frame) this.#end({ channel, reason: 'failed' });
    else if (!this.#enqueueLive({ channel, frame })) this.#end({ channel, reason: 'cut_off' });
  }

  /**
   * Tells a channel of the writer the items in progress, taken now, at the join: after the history
   * and before what was told while it was read, so the live frames that follow continue them. A
   * conversation's channel, a command's output and a channel that ended in `closed` have none.
   */
  #tellOpenItems(resolved: ResolvedChannel): void {
    const { channel, output } = resolved;

    if (isConversationChannel(channel) || output || !this.#writer) return;

    for (const event of this.#writer.openItems(channel)) {
      this.#sendLive({ channel, event });

      if (this.#states.get(channel)?.ended) return;
    }
  }

  /** Queues a frame of `channel`, counted against the pool; false, queuing nothing, if it does not fit. */
  #enqueue(params: { channel: ChannelName; frame: SubscribeFrame; live: boolean }): boolean {
    const bytes = bytesOfFrame(params.frame);

    if (!this.#pool.take(bytes)) return false;

    this.#queue.push({ ...params, bytes });

    return true;
  }

  /** Queues a live frame, unless its channel already has as many waiting as a consumer may leave. */
  #enqueueLive(params: { channel: ChannelName; frame: SubscribeFrame }): boolean {
    if (this.#queue.liveQueued(params.channel) >= MAX_QUEUED_FRAMES) return false;

    return this.#enqueue({ ...params, live: true });
  }

  /**
   * Ends `channel` for this subscription. A cut-off consumer will not get the live frames that
   * wait, so its cursor is that of the newest frame it will still get, which it resumes after.
   */
  #end(params: { channel: ChannelName; reason: ChannelEndFrame['reason'] }): void {
    const { channel, reason } = params;
    const state = this.#states.get(channel);

    if (!state || state.ended) return;

    state.ended = true;
    state.stop();

    if (reason === 'cut_off') this.#pool.give(this.#queue.dropLive(channel));

    const cursor = this.#queue.lastCursor(channel) ?? state.delivered;
    const frame = endFrame({ channel, reason, cursor });

    this.#enqueue({ channel, frame, live: false });
  }
}
