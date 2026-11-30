import type { ChannelStat, UnreadableRecord } from '@sheavly/core/store/store.types';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import { nothingMigrated } from './channel-profile.utils.js';
import { UNREADABLE_RECORD_REVISION } from './migration.constants.js';
import type { ChannelMigrationResult } from './migration.types.js';

/** Whether a stat is the one of the same channel with the same size and modification time. */
const equalTo = (held: ChannelStat) => (current: ChannelStat) =>
  held.channel === current.channel &&
  held.size === current.size &&
  held.mtimeMs === current.mtimeMs;

/**
 * The stats of the node channels only: the conversation's own channels (the tree, the usage) are
 * written while it runs and are not what a migration looks at, so a change of them is no change.
 */
export const nodeChannelStats = (stats: readonly ChannelStat[]): ChannelStat[] =>
  stats.filter(({ channel }) => !isConversationChannel(channel));

/**
 * The channels the record holds as unreadable that are as it saw them: the same size and
 * modification time now. One that differs in either was written since and is read again.
 */
export function knownUnreadable(params: {
  record: UnreadableRecord | undefined;
  stats: readonly ChannelStat[];
}): Set<string> {
  const { record, stats } = params;
  const known = (record?.channels ?? []).filter((held) => stats.some(equalTo(held)));

  return new Set(known.map(({ channel }) => channel));
}

/**
 * Whether the record holds a failure of the whole migration and every channel is as it was then:
 * the same channels, each with the same size and modification time. A channel added, removed or
 * written is a change, and the migration is tried again.
 */
export function failureUnchanged(params: {
  record: UnreadableRecord | undefined;
  stats: readonly ChannelStat[];
}): boolean {
  const { record, stats } = params;
  const sizes = record?.failure?.sizes ?? [];

  if (!record?.failure || sizes.length !== stats.length) return false;

  return sizes.every((held) => stats.some(equalTo(held)));
}

/**
 * The record of `unreadable` (the unreadable candidates), each with its stat now. A channel with no
 * stat (gone since it was looked at) is left out: nothing says what it was.
 */
export function recordOf(params: {
  unreadable: readonly string[];
  stats: readonly ChannelStat[];
}): UnreadableRecord {
  const wanted = new Set(params.unreadable);

  return {
    revision: UNREADABLE_RECORD_REVISION,
    channels: params.stats.filter(({ channel }) => wanted.has(channel)),
  };
}

/**
 * `record` when it was written under this migration's revision, else `undefined`: what an earlier
 * or a later release found unreadable is not trusted, since this one may read it, so the channels
 * are read and the next write replaces the stale record.
 */
export const currentRecord = (
  record: UnreadableRecord | undefined,
): UnreadableRecord | undefined =>
  record?.revision === UNREADABLE_RECORD_REVISION ? record : undefined;

/** Whether `next` says what `existing` already does: no failure, and the same channels and stats. */
export function sameRecord(params: {
  existing: UnreadableRecord | undefined;
  next: UnreadableRecord;
}): boolean {
  const { existing, next } = params;

  if (existing === undefined) return next.channels.length === 0 && next.failure === undefined;

  return (
    existing.failure === undefined &&
    next.failure === undefined &&
    existing.channels.length === next.channels.length &&
    existing.channels.every((held) => next.channels.some(equalTo(held)))
  );
}

/** What a run says when the earlier one failed as a whole and nothing changed: nothing was tried. */
export const nothingTriedAfterFailure = (): ChannelMigrationResult => ({
  ...nothingMigrated(false),
  skippedAfterFailure: true,
});
