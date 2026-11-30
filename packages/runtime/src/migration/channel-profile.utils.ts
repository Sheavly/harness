import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type {
  ChannelMigrationResult,
  ChannelProfile,
  DropReason,
  UnmappedReason,
} from './migration.types.js';
import { rewriteSpawnedAt, unmappableReason } from './migration.utils.js';
import { openedNodeSchema, spawnedAtPositionSchema } from './migration.validator.js';

/** Maps by channel: for each migrated channel, its named old cursors to their new ones. */
type MapsByChannel = ReadonlyMap<string, ReadonlyMap<string, string>>;

/**
 * What a channel is to the migration, from its first entry alone (`undefined` for a channel with
 * none). An entry that is not `opened` with a node that has a kind is not one the migration can
 * tell, so the channel is left alone and not reported: it may be anything, and the repair of lost
 * channels reads it as it always did. A channel that already names a form is left alone, whatever
 * it is.
 */
export function profileOf(params: {
  channel: string;
  first: ChannelEntry | undefined;
}): ChannelProfile {
  const { channel, first } = params;
  const left: ChannelProfile = { channel, role: 'left', parent: undefined };
  const opened = openedNodeSchema.safeParse(first);

  if (!opened.success || first?.format !== undefined) return left;

  const position = spawnedAtPositionSchema.safeParse(first?.spawnedAt);
  const parent = position.success ? position.data : undefined;

  if (opened.data.node.kind === 'agent') return { channel, role: 'agent', parent };

  return parent ? { channel, role: 'work', parent } : left;
}

/**
 * The old cursors of each agent channel its children name, by the channel: the only positions the
 * transform of that channel keeps a new cursor for.
 */
export function namedCursors(profiles: readonly ChannelProfile[]): Map<string, Set<string>> {
  const agents = new Set(
    profiles.filter((profile) => profile.role === 'agent').map((profile) => profile.channel),
  );
  const named = new Map<string, Set<string>>();

  for (const { parent } of profiles) {
    if (!parent || !agents.has(parent.channel)) continue;

    const cursors = named.get(parent.channel) ?? new Set<string>();

    cursors.add(parent.cursor);
    named.set(parent.channel, cursors);
  }

  return named;
}

/**
 * The channels to leave in the earlier form because an ancestor is unreadable: the channels whose
 * `spawnedAt` chain reaches an unreadable agent channel, or loops (a hostile log may name itself).
 * A chain that ends at a channel that is not looked at (a missing parent, one already in a form) is
 * fine. Each walk visits a channel at most once, so it is bounded by the number of channels.
 */
export function channelsBehindUnreadable(params: {
  profiles: readonly ChannelProfile[];
  unreadable: ReadonlySet<string>;
}): string[] {
  const { profiles, unreadable } = params;
  const byChannel = new Map(profiles.map((profile) => [profile.channel, profile]));
  // Whether a channel's chain, from its parent up, reaches an unreadable one: each is walked once.
  const behind = new Map<string, boolean>();

  return profiles
    .filter((profile) => profile.role !== 'left' && !unreadable.has(profile.channel))
    .filter((profile) =>
      isBehindUnreadable({ channel: profile.channel, byChannel, unreadable, behind }),
    )
    .map((profile) => profile.channel);
}

/**
 * Walks up from `channel` until the chain ends, reaches an unreadable channel, loops, or meets a
 * channel already decided, then gives every channel of the walk that answer. Iterative, so a long
 * chain does not grow the stack.
 */
function isBehindUnreadable(params: {
  channel: string;
  byChannel: ReadonlyMap<string, ChannelProfile>;
  unreadable: ReadonlySet<string>;
  behind: Map<string, boolean>;
}): boolean {
  const { byChannel, unreadable, behind } = params;
  const walked = new Set<string>();
  let channel = params.channel;
  let answer: boolean | undefined = behind.get(channel);

  while (answer === undefined) {
    walked.add(channel);

    const parent = byChannel.get(channel)?.parent?.channel;

    if (parent === undefined) answer = false;
    else if (unreadable.has(parent) || walked.has(parent)) answer = true;
    else answer = behind.get(parent);

    if (parent !== undefined) channel = parent;
  }

  for (const walkedChannel of walked) behind.set(walkedChannel, answer);

  return answer;
}

/** The map of `profile`'s parent when that channel was migrated, and none otherwise. */
export const parentMapOf = (params: { profile: ChannelProfile; maps: MapsByChannel }) =>
  params.profile.parent ? params.maps.get(params.profile.parent.channel) : undefined;

/**
 * What moving each child's `spawnedAt` through its migrated parent's map comes to: the children
 * it moves, and, by reason, the ones that name a position the new log does not have. A child of a
 * channel that was not migrated has nothing to move.
 */
export function planMoves(params: { profiles: readonly ChannelProfile[]; maps: MapsByChannel }): {
  rewritten: string[];
  unmapped: Record<UnmappedReason, number>;
} {
  const { profiles, maps } = params;
  const rewritten: string[] = [];
  const unmapped = noUnmapped();

  for (const profile of profiles) {
    const { parent } = profile;
    const map = parentMapOf({ profile, maps });

    if (!parent || !map) continue;

    // Only `spawnedAt` is read: the rest of the entry is not needed to tell what becomes of it.
    const opened = {
      channel: profile.channel,
      cursor: 's0',
      at: 0,
      type: 'opened',
      spawnedAt: parent,
    };
    const { outcome } = rewriteSpawnedAt({ opened, map });

    if (outcome === 'rewritten') rewritten.push(profile.channel);
    else if (outcome === 'unmapped') unmapped[unmappableReason(parent.cursor) ?? 'past_end'] += 1;
  }

  return { rewritten, unmapped };
}

/** No entry dropped for any reason. */
export const noDrops = (): Record<DropReason, number> => ({
  invalid_event: 0,
  unplaced_stub: 0,
  text_stub: 0,
  reasoning_stub: 0,
  item_refused: 0,
});

/** No child left with a position that was not mapped. */
const noUnmapped = (): Record<UnmappedReason, number> => ({
  malformed: 0,
  other_kind: 0,
  past_end: 0,
});

/** Adds the counts of `more` to `total`, for each of `reasons`. */
export function addCounts<Reason extends string>(params: {
  total: Record<Reason, number>;
  more: Readonly<Record<Reason, number>>;
  reasons: readonly Reason[];
}): void {
  for (const reason of params.reasons) params.total[reason] += params.more[reason];
}

/** What a migration that found nothing to do says. */
export const nothingMigrated = (redone: boolean): ChannelMigrationResult => ({
  migrated: [],
  rewritten: [],
  unreadable: [],
  dropped: noDrops(),
  unmapped: noUnmapped(),
  redone,
  skipped: [],
  skippedAfterFailure: false,
});
