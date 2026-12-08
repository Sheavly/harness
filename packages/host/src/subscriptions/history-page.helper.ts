import type { ChannelEntry, ChannelLog } from '@sheavly/core/store/store.types';
import { cursorKind, cursorNumber } from '@sheavly/protocol/channel/channel.utils';
import { ConversationsError } from '../errors/conversations.errors.js';
import { SubscriptionError } from '../errors/subscription.errors.js';
import type { HeldBytes } from './held-bytes.service.js';
import { cursorOutOfRange, holdEntry, kindOf } from './subscription-read.helper.js';
import { MAX_SUBSCRIBE_READ_BYTES, NO_SUCH_CHANNEL } from './subscriptions.constants.js';

/**
 * Reads the page of at most `limit` entries that come just before the entry with cursor `before`
 * in `log`, oldest first: fewer when the log begins sooner, none when `before` is its first entry.
 * Only a channel that numbers its entries has places to count back from, so a byte channel
 * (a command's output) is `bad_request`; `before` that is no entry of the log is
 * `cursor_out_of_range`, and `not_found` is a log with no entry. Only the entries of the page are
 * read (a numbered channel's cursor is its entry's place, so the store seeks to the one before),
 * and they are held against `MAX_SUBSCRIBE_READ_BYTES` as a subscribe request's history is: past
 * it the request is refused, never cut, and the client asks for fewer. They are held against
 * `pool` too, the bytes the conversation's subscriptions and pages may hold together, while the
 * read goes on (`too_many_subscriptions` when they do not fit), and given back when it ends: the
 * pool counts the read, and the page is returned at once, not queued for a consumer, so the
 * entries are still in memory while the caller turns them into its answer. An aborted `signal`
 * stops the read, before the store is asked anything if it already was, which rejects with its
 * reason.
 */
export async function readHistoryPage(params: {
  log: ChannelLog;
  before: string;
  limit: number;
  pool: HeldBytes;
  signal?: AbortSignal | undefined;
}): Promise<ChannelEntry[]> {
  const { log, before, limit, pool, signal } = params;

  signal?.throwIfAborted();

  const { count } = await log.head();
  const kind = await kindOf(log);

  if (kind === undefined) {
    throw new ConversationsError({ reason: 'not_found', message: NO_SUCH_CHANNEL });
  }

  if (kind !== 'sequence' || cursorKind(before) !== 'sequence') {
    throw new SubscriptionError({
      reason: 'bad_request',
      message: 'Only a channel that numbers its entries can be read page by page',
    });
  }

  const place = cursorNumber(before);

  if (place >= count) throw cursorOutOfRange(before);

  const first = Math.max(0, place - limit);

  if (first === place) return [];

  return holdPage({
    entries: log.read(first === 0 ? 'start' : { after: `s${String(first - 1)}` }),
    take: place - first,
    pool,
    signal,
  });
}

/**
 * The first `take` of `entries`, charged to a read budget of `MAX_SUBSCRIBE_READ_BYTES` (refused
 * past it) and to `pool`, which gets back what the page held when the read ends, failed or not.
 */
async function holdPage(params: {
  entries: AsyncIterable<ChannelEntry>;
  take: number;
  pool: HeldBytes;
  signal?: AbortSignal | undefined;
}): Promise<ChannelEntry[]> {
  const { entries, take, pool, signal } = params;
  const budget = { left: MAX_SUBSCRIBE_READ_BYTES };
  const taken = { bytes: 0 };
  const page: ChannelEntry[] = [];

  try {
    for await (const entry of entries) {
      signal?.throwIfAborted();
      holdEntry({ entry, budget, pool, taken });
      page.push(entry);

      // Stops the read here: the rest of the log is not the page's.
      if (page.length >= take) break;
    }
  } finally {
    pool.give(taken.bytes);
  }

  return page;
}
