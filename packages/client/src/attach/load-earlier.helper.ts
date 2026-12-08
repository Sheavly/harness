import { compareEntryOrder, cursorNumber } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { HistoryPage } from '@sheavly/protocol/subscription/history-page.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import type { createClient } from '../client/client.helper.js';
import { EARLIER_PAGE_ENTRIES } from './attach.constants.js';
import type { AttachedEntry, EarlierCursors } from './attach.types.js';
import { entryOf, isOverReadBound } from './attach.utils.js';

type Client = ReturnType<typeof createClient>;
type PageEntry = HistoryPage['entries'][number];

/** What one channel's page gave, with the cursor it was asked before. */
type ChannelPage = { channel: string; before: string; entries: readonly PageEntry[] };

/**
 * The page of `limit` entries before `before` on `channel`; a page the server refuses as over what
 * a request may read is asked again with a quarter as many, down to one entry, whose refusal is
 * thrown (as is any other).
 */
async function readPage(params: {
  client: Client;
  id: ConversationId;
  channel: string;
  before: string;
  limit: number;
  signal: AbortSignal;
}): Promise<readonly PageEntry[]> {
  const { client, id, channel, before, signal } = params;
  let limit = params.limit;

  for (;;) {
    try {
      const page = await client.call('queryHistoryPage', {
        id,
        body: { channel, before, limit },
        signal,
      });

      return page.entries;
    } catch (caughtError) {
      if (!isOverReadBound(caughtError) || limit <= 1) throw caughtError;
    }

    limit = Math.max(1, Math.floor(limit / 4));
  }
}

/**
 * Reads the entries that come before what an attach replayed (`Attached.earlier`): up to `limit`
 * (`EARLIER_PAGE_ENTRIES` unless given) of each channel that has entries before its first, one
 * channel after the other, and keeps the ones that can be drawn now (`newestWindow`): so that what
 * a later call draws is all older than what this one did, across channels. They come in the order
 * they happened, each with `tree` around it as it is (a tree entry of the past is not folded over
 * a tree that already includes it), and `earlier` says where the next call reads on from: empty
 * once everything is loaded. `tree` is the tree the reader holds (`Attached.tree`). An entry of
 * another family than the tree's and a node's is dropped, as a follower drops it.
 *
 * It throws `RefusedError` as the server refused: `not_found` for a conversation that is not
 * running, `cursor_out_of_range` for a cursor no entry of the channel has. An abort throws
 * `signal.reason`. It changes nothing on the server, so a call that failed can be made again.
 */
export async function loadEarlier(params: {
  client: Client;
  id: ConversationId;
  earlier: EarlierCursors;
  tree: TreeView;
  limit?: number;
  signal: AbortSignal;
}): Promise<{ entries: AttachedEntry[]; earlier: EarlierCursors }> {
  const { client, id, earlier, tree, signal } = params;
  const limit = params.limit ?? EARLIER_PAGE_ENTRIES;
  const pages: ChannelPage[] = [];

  for (const [channel, before] of earlier) {
    // Said before each read, not after: a reader that left stops the next page, not the last.
    signal.throwIfAborted();
    pages.push({
      channel,
      before,
      entries: await readPage({ client, id, channel, before, limit, signal }),
    });
  }

  const window = newestWindow(pages);

  return {
    entries: window.kept.flatMap((entry) => {
      const source = entryOf(entry);

      return source ? [{ entry: source, before: tree, after: tree }] : [];
    }),
    earlier: window.earlier,
  };
}

/**
 * The entries of `pages` that can be drawn now, oldest first, and where each channel is read on from.
 * A channel with entries before its page may hold ones older than anything on it, so nothing older
 * than the newest first entry of such a channel is kept: drawn now, it would come before what a
 * later call draws. That entry's own channel keeps its whole page, so a call always moves on. A
 * channel's cursor goes back only by what was kept: an entry left out is read again next time.
 */
function newestWindow(pages: readonly ChannelPage[]): {
  kept: PageEntry[];
  earlier: EarlierCursors;
} {
  const floor = pages
    .flatMap(({ entries }) => entries.slice(0, 1))
    .filter((first) => cursorNumber(first.cursor) > 0)
    .toSorted((a, b) => compareEntryOrder({ a, b }))
    .at(-1);
  const kept = new Set(
    pages
      .flatMap(({ entries }) => entries)
      .filter((entry) => floor === undefined || compareEntryOrder({ a: floor, b: entry }) <= 0),
  );

  return {
    kept: [...kept].toSorted((a, b) => compareEntryOrder({ a, b })),
    earlier: new Map(
      pages.flatMap(({ channel, before, entries }) => {
        if (entries.length === 0) return [];

        const first = entries.find((entry) => kept.has(entry));

        // Nothing of the page was kept: it is asked again from where it was. Otherwise the channel
        // goes on before its first kept entry, unless that is the first the channel has.
        if (!first) return [[channel, before] as const];

        return cursorNumber(first.cursor) > 0 ? [[channel, first.cursor] as const] : [];
      }),
    ),
  };
}
