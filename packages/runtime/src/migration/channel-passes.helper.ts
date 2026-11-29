import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { ChannelUnreadableError } from '../errors/migration.errors.js';
import { transformAgentChannel } from './channel-transform.helper.js';
import { profileOf } from './channel-profile.utils.js';
import { firstEntryOf } from './migration-source.helper.js';
import type { ChannelProfile, MeasuredChannel, MigrationSource } from './migration.types.js';
import { rewriteSpawnedAt } from './migration.utils.js';

/**
 * What each channel is, from its first entry; only that entry of each is read. A channel whose
 * first entry the store cannot read is left alone and not reported here: it cannot be told from
 * a channel that is no agent's, and the repair of lost channels, which reads it next, reports a
 * damaged file. One damaged file does not stop the rest from migrating. When finishing an earlier
 * run the failure is thrown instead: a channel it holds an original of is never left out.
 */
export async function profileChannels(source: MigrationSource): Promise<ChannelProfile[]> {
  const profiles: ChannelProfile[] = [];

  for (const channel of source.channels) {
    try {
      profiles.push(profileOf({ channel, first: await firstEntryOf(source.read(channel)) }));
    } catch (caughtError) {
      if (source.redo || !(caughtError instanceof StoreError)) throw caughtError;

      profiles.push(profileOf({ channel, first: undefined }));
    }
  }

  return profiles;
}

/**
 * The dry pass over one agent channel: reads it through the transform, one entry at a time,
 * and keeps none, to learn its map, what it drops and whether it can be read at all.
 */
export async function measureChannel(params: {
  source: MigrationSource;
  channel: string;
  named: ReadonlySet<string>;
}): Promise<MeasuredChannel> {
  const { source, channel, named } = params;
  const transform = transformAgentChannel({ channel, entries: source.read(channel), named });

  try {
    await discard(transform.entries);
  } catch (caughtError) {
    if (caughtError instanceof StoreError) return { unreadable: 'store_read' };

    if (caughtError instanceof ChannelUnreadableError) return { unreadable: caughtError.reason };

    throw caughtError;
  }

  const result = transform.result();

  return result.unreadable ? { unreadable: result.unreadable.reason } : { result };
}

/** `entries` with the first, the `opened` entry, moved through `map` (see `rewriteSpawnedAt`). */
export async function* withFirstEntryMoved(params: {
  entries: AsyncIterable<ChannelEntry>;
  map: ReadonlyMap<string, string> | undefined;
}): AsyncGenerator<ChannelEntry> {
  const { entries, map } = params;
  let first = true;

  for await (const entry of entries) {
    yield first && map ? rewriteSpawnedAt({ opened: entry, map }).entry : entry;
    first = false;
  }
}

/** Reads `entries` to the end, one at a time, and keeps none: how many there were. */
async function discard(entries: AsyncIterable<ChannelEntry>): Promise<number> {
  let count = 0;

  for await (const _entry of entries) count += 1;

  return count;
}
