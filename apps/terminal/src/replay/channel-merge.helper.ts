import { compareEntryOrder } from '@sheavly/protocol/channel/channel.utils';
import type { ReplayEntry } from './replay.types.js';

/** The next entry of `source`, or undefined once it has no more. */
async function pullFrom(source: AsyncIterator<ReplayEntry>): Promise<ReplayEntry | undefined> {
  const next = await source.next();

  return next.done === true ? undefined : next.value;
}

/** The source whose head is first in write order, with that head; none once every head is gone. */
function earliestHead(
  heads: readonly (ReplayEntry | undefined)[],
): { source: number; entry: ReplayEntry } | undefined {
  let earliest: { source: number; entry: ReplayEntry } | undefined;

  for (const [source, entry] of heads.entries()) {
    if (entry === undefined) continue;

    if (earliest === undefined || compareEntryOrder({ a: entry, b: earliest.entry }) < 0) {
      earliest = { source, entry };
    }
  }

  return earliest;
}

/**
 * The entries of `sources` in the order they were written, as the chat's live attach orders them
 * (`compareEntryOrder`: an entry with no stamp is the oldest, then `at`, channel and cursor).
 * Each source holds one channel, whose entries are already in increasing order, so this is a merge
 * that holds one entry per source and pulls the next from a source only when its last was
 * yielded: memory is the number of channels, never the number of entries. A source that is not in
 * increasing order on its own (a hand-edited log) is merged as it comes, not sorted, so only a
 * full sort would put its entries in order: its reader counts those entries (`outOfOrder`) so
 * the difference is said, never silent. The sources are closed when the merge ends, fails or is
 * abandoned.
 */
export async function* mergeEntries(
  sources: readonly AsyncIterator<ReplayEntry>[],
): AsyncGenerator<ReplayEntry> {
  try {
    const heads = await Promise.all(sources.map(pullFrom));

    for (let next = earliestHead(heads); next !== undefined; next = earliestHead(heads)) {
      yield next.entry;
      // Pulled after the yield: a reader that stops after an entry reads no more of its channel.
      const source = sources[next.source];

      heads[next.source] = source === undefined ? undefined : await pullFrom(source);
    }
  } finally {
    for (const source of sources) await source.return?.();
  }
}
