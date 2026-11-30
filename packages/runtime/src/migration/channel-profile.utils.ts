import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type {
  ChannelMigrationResult,
  ChannelProfile,
  DropReason,
  HeldChannel,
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
 * The channels to leave in the earlier form because the tree they belong to has an unreadable
 * channel. A tree is the channels linked by `spawnedAt` under one root (a channel with no parent,
 * or whose parent is not looked at). Every readable channel of a tree with an unreadable one is
 * held: a descendant of an unreadable channel, or a chain that loops (a hostile log may name
 * itself), as `parent_unreadable`; any other (an ancestor, a sibling, their descendants) as
 * `linked_unreadable`. A loop is its own tree, with what hangs off it. Iterative and memoised,
 * so it is bounded by the number of channels.
 */
export function channelsHeld(params: {
  profiles: readonly ChannelProfile[];
  unreadable: ReadonlySet<string>;
}): HeldChannel[] {
  const { unreadable } = params;
  const looked = params.profiles.filter((profile) => profile.role !== 'left');
  const byChannel = new Map(looked.map((profile) => [profile.channel, profile]));
  // Whether a channel's chain, from its parent up, reaches an unreadable one: each is walked once.
  const behind = new Map<string, boolean>();
  const roots = rootsOf(byChannel);
  const damaged = new Set<string>();

  for (const { channel } of looked) {
    const isBehind = isBehindUnreadable({ channel, byChannel, unreadable, behind });

    if (unreadable.has(channel) || isBehind) damaged.add(roots.get(channel) ?? channel);
  }

  return looked
    .filter(({ channel }) => !unreadable.has(channel) && damaged.has(roots.get(channel) ?? channel))
    .map(({ channel }) => ({
      channel,
      reason: behind.get(channel) ? 'parent_unreadable' : 'linked_unreadable',
    }));
}

/**
 * The root of the tree of each channel. A chain that loops has the smallest name of the loop as
 * its root, so the loop and what hangs off it are one tree. Each channel is walked once.
 */
function rootsOf(byChannel: ReadonlyMap<string, ChannelProfile>): Map<string, string> {
  const roots = new Map<string, string>();

  for (const start of byChannel.keys()) {
    const walked: string[] = [];
    const position = new Map<string, number>();
    let channel = start;
    let root: string | undefined = roots.get(channel);

    while (root === undefined) {
      position.set(channel, walked.length);
      walked.push(channel);

      const parent = byChannel.get(channel)?.parent?.channel;

      if (parent === undefined || !byChannel.has(parent)) root = channel;
      else if (position.has(parent)) root = walked.slice(position.get(parent)).sort()[0];
      else if (roots.has(parent)) root = roots.get(parent);
      else channel = parent;
    }

    for (const walkedChannel of walked) roots.set(walkedChannel, root ?? walkedChannel);
  }

  return roots;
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
