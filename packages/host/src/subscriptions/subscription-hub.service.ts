import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { historyPageQuerySchema } from '@sheavly/protocol/subscription/history-page.validator';
import type {
  HistoryPage,
  HistoryPageQuery,
} from '@sheavly/protocol/subscription/history-page.types';
import type {
  ServedEntry,
  SubscribeRequest,
} from '@sheavly/protocol/subscription/subscription.types';
import { subscribeRequestSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { ConversationsError } from '../errors/conversations.errors.js';
import { SubscriptionError } from '../errors/subscription.errors.js';
import type { LiveConversation } from '../conversations/conversations.types.js';
import { HeldBytes } from './held-bytes.service.js';
import { holdPresence } from './presence-hold.helper.js';
import { readHistoryPage } from './history-page.helper.js';
import { entryFrame } from './subscription-frames.utils.js';
import { checkPosition, kindOf, outputRefOf } from './subscription-read.helper.js';
import { Subscription } from './subscription.service.js';
import {
  MAX_HELD_BYTES,
  MAX_SUBSCRIBE_READ_BYTES,
  MAX_SUBSCRIPTION_CONNECTIONS,
  NO_SUCH_CHANNEL,
} from './subscriptions.constants.js';
import type { OutputSource, ResolvedChannel } from './subscriptions.types.js';

const noSuchChannel = () =>
  new ConversationsError({ reason: 'not_found', message: NO_SUCH_CHANNEL });

/**
 * What a connection that claims to answer approvals (`approvals: true`) is to the conversation: one
 * that is listening, so a request for approval waits for an answer instead of being refused for want
 * of one, for as long as the connection is open. A claim, not a check: the same as the
 * conversation's own stream makes with its flag. Returns the way to stop listening, which is safe to
 * call more than once, and `confirm`, which records the claim as accepted (the conversation then
 * keeps asking after the claimant leaves). Both do nothing for a request that makes no claim.
 */
function listenForApprovals(params: { live: LiveConversation; request: SubscribeRequest }): {
  stop: () => void;
  confirm: () => void;
} {
  const { live, request } = params;

  if (request.approvals !== true) return { stop: () => undefined, confirm: () => undefined };

  const listener = () => undefined;

  return {
    stop: live.harness.approvals.subscribe(listener),
    confirm: () => live.harness.approvals.confirmApprover(listener),
  };
}

/**
 * The subscriptions a host serves, by conversation: it decides whether a request may be served
 * (the connections a conversation holds, the channels it has, the positions they can be asked
 * for), and opens the subscription. A conversation closing needs nothing of it: the writer ends
 * every channel it writes, and a subscription ends with its channels.
 *
 * A channel is the conversation's only if its store lists it: another conversation's node, an
 * unknown id and the tree channel of a conversation that stores none all answer `not_found` with
 * one message, so a request learns nothing about channels it cannot reach.
 */
export class SubscriptionHub {
  readonly #store: ConversationStore | undefined;
  /**
   * Per conversation with subscriptions open or being opened: how many, which is what the
   * connection bound counts, and the bytes they may hold together. Gone with the last of them.
   */
  readonly #held = new Map<ConversationId, { count: number; pool: HeldBytes }>();

  constructor(params: { store: ConversationStore | undefined }) {
    this.#store = params.store;
  }

  /**
   * Opens a subscription to the channels `request` names, in conversation `id` (`live`). Refuses,
   * before reading anything of the history, a request for a channel the conversation does not have
   * (`not_found`), a position it cannot be asked for (`bad_request`) or a conversation that serves
   * as many as it may (`too_many_subscriptions`); then reads, and refuses a position its log cannot
   * start at (`cursor_out_of_range`), a read over `MAX_SUBSCRIBE_READ_BYTES` (`bad_request`) or
   * history that does not fit in what the conversation's subscriptions may hold
   * (`too_many_subscriptions`). An aborted `signal` stops the read. The request is parsed again, so
   * a caller that built one by hand gets the contract's bounds too (a ZodError for one it refuses,
   * such as `approvals` with no tree channel). A request with `approvals: true` counts as someone
   * who can answer approvals until the subscription closes, or the request is refused; only an
   * opened subscription makes the conversation keep asking after it leaves. A request that follows
   * the views channel counts as an attached UI, with the `ui` it sent, from the moment its
   * subscription has opened until it closes. The caller closes what it gets.
   */
  async open(params: {
    id: ConversationId;
    live: LiveConversation;
    request: SubscribeRequest;
    signal?: AbortSignal | undefined;
  }): Promise<Subscription> {
    const { id, live, signal } = params;
    const request = subscribeRequestSchema.parse(params.request);
    const { pool, release: releaseConnection } = this.#reserve(id);
    // Listening before the request is validated: an approval asked while its history is read waits
    // too. Only a subscription that opens confirms the approver, so a refused claim never makes
    // later requests wait; a request already waiting when it is refused stays pending.
    const approver = listenForApprovals({ live, request });
    // Unlike the approver, counted only once the subscription has opened: a refused or aborted
    // request is never a UI, and nothing counts it after its subscription closed.
    const presence = holdPresence({ presence: live.harness.presence, request });
    const release = () => {
      releaseConnection();
      approver.stop();
      presence.stop();
    };

    try {
      // A channel of the conversation itself is listed once its first entry is stored, which is
      // queued when the conversation starts: a client that asks at once must not be told it has none.
      await live.harness.conversationChannels?.flush(
        request.subscriptions.map(({ channel }) => channel),
      );

      const channels = await this.#resolve({ id, request });

      signal?.throwIfAborted();

      const subscription = await Subscription.open({
        writer: live.harness.nodeChannels,
        conversation: live.harness.conversationChannels,
        output: this.#outputOf({ id, live }),
        channels,
        budget: { left: MAX_SUBSCRIBE_READ_BYTES },
        pool,
        signal,
        onClose: release,
      });

      approver.confirm();
      presence.confirm();

      return subscription;
    } catch (caughtError) {
      release();
      throw caughtError;
    }
  }

  /**
   * Reads the page of entries just before `query.before` on the channel `query` names, in
   * conversation `id` (`live`): a node's channel or one of the conversation's own, any that
   * numbers its entries (`bad_request` for one that counts bytes, a command's output). A channel
   * the conversation does not have is `not_found` as for a subscription, a `before` that is no
   * entry of it `cursor_out_of_range`, and a page over `MAX_SUBSCRIBE_READ_BYTES` `bad_request`:
   * ask for fewer. An entry the contract does not know is `storage_failed`, as it ends a
   * subscription's channel as failed. It follows nothing: the page is what is stored now. While it
   * reads it is one of the conversation's connections and what it holds is charged to the pool
   * its subscriptions share, so pages asked at once cannot hold more together than they may
   * (`too_many_subscriptions`: ask again). The query is parsed again, as a subscribe request is.
   */
  async page(params: {
    id: ConversationId;
    live: LiveConversation;
    query: HistoryPageQuery;
    signal?: AbortSignal | undefined;
  }): Promise<HistoryPage> {
    const query = historyPageQuerySchema.parse(params.query);
    const { pool, release } = this.#reserve(params.id);

    try {
      return await this.#readPage({ ...params, query, pool });
    } finally {
      release();
    }
  }

  /** The reading of `page`, once it holds its connection: the channel, its entries and their check. */
  async #readPage(params: {
    id: ConversationId;
    live: LiveConversation;
    query: HistoryPageQuery;
    pool: HeldBytes;
    signal?: AbortSignal | undefined;
  }): Promise<HistoryPage> {
    const { id, live, pool, signal } = params;
    const { channel, before, limit } = params.query;

    // Listed once its first entry is stored, which is queued when the conversation starts.
    await live.harness.conversationChannels?.flush([channel]);

    const store = this.#store;
    const stored = store ? await store.channels(id) : [];
    const log = store && stored.includes(channel) ? store.channel({ id, channel }) : undefined;

    if (!log) throw noSuchChannel();

    const entries: ServedEntry[] = [];

    for (const kept of await readHistoryPage({ log, before, limit, pool, signal })) {
      const entry = entryFrame(kept);

      if (!entry) {
        throw new ConversationsError({
          reason: 'storage_failed',
          message: 'A stored entry of this channel is not one the contract knows',
        });
      }

      entries.push(entry);
    }

    return { entries };
  }

  /** Where a command's complete output of conversation `id` is read and followed; none when the host stores nothing. */
  #outputOf(params: { id: ConversationId; live: LiveConversation }): OutputSource | undefined {
    const { id, live } = params;

    return (
      this.#store && {
        reader: this.#store.outputs(id),
        follow: (follow) => live.harness.tasks.followOutput(follow),
      }
    );
  }

  /**
   * Takes one of the conversation's connections, or refuses; gives the bytes its subscriptions may
   * hold together, and the way to give the connection back, which is safe to call more than once.
   */
  #reserve(id: ConversationId): { pool: HeldBytes; release: () => void } {
    const held = this.#held.get(id) ?? { count: 0, pool: new HeldBytes(MAX_HELD_BYTES) };

    if (held.count >= MAX_SUBSCRIPTION_CONNECTIONS) {
      throw new SubscriptionError({
        reason: 'too_many_subscriptions',
        message: `This conversation serves ${String(MAX_SUBSCRIPTION_CONNECTIONS)} subscriptions already: ask again when one has ended`,
      });
    }

    held.count += 1;
    this.#held.set(id, held);

    let released = false;

    return {
      pool: held.pool,
      release: () => {
        if (released) return;

        released = true;
        held.count -= 1;

        if (held.count <= 0 && this.#held.get(id) === held) this.#held.delete(id);
      },
    };
  }

  /** The channels of `request` as the conversation has them, each checked for its position. */
  async #resolve(params: {
    id: ConversationId;
    request: SubscribeRequest;
  }): Promise<ResolvedChannel[]> {
    const { id, request } = params;
    const store = this.#store;
    const stored = new Set(store ? await store.channels(id) : []);
    const channels: ResolvedChannel[] = [];

    // Every name is looked up before any log is opened, so which of them is missing is not told.
    for (const { channel } of request.subscriptions) {
      if (!stored.has(channel)) throw noSuchChannel();
    }

    for (const { channel, from } of request.subscriptions) {
      const log = store?.channel({ id, channel });
      const kind = log && (await kindOf(log));

      if (!log || !kind) throw noSuchChannel();

      checkPosition({ from, kind });

      // Only a command's or a service's channel, which counts bytes, has output to read.
      const output = kind === 'byte' ? await outputRefOf({ log, channel }) : undefined;

      channels.push({ channel, from, log, kind, output });
    }

    return channels;
  }
}
