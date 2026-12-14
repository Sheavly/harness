import { now } from '@sheavly/core/clock/clock.helper';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry, ConversationStore, NewChannel } from '@sheavly/core/store/store.types';
import { PreChannelError } from '@sheavly/runtime/errors/pre-channel.errors';
import { ExistingChannelsTree } from '@sheavly/runtime/migration/pre-channel/pre-channel-existing.service';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { PreChannelBuilder } from '@sheavly/runtime/migration/pre-channel/pre-channel-builder.service';
import { SkippedEntryTally } from '@sheavly/runtime/migration/pre-channel/pre-channel-skipped.service';
import { WARNING_PROBLEMS } from '@sheavly/runtime/migration/pre-channel/pre-channel.constants';
import type { PreChannelSet } from '@sheavly/runtime/migration/pre-channel/pre-channel-report.types';
import type { BuildProblem } from '@sheavly/runtime/migration/pre-channel/pre-channel.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type {
  PreChannelCounts,
  PreChannelFailureReason,
  PreChannelMigration,
  RunningMigration,
  StoredChannelsProblem,
} from './conversations.types.js';
import { tellProblem, thrownName } from './conversations.utils.js';
import { refusedForFormat } from './format-refusal.helper.js';

/**
 * Gives a conversation stored before the channel layout its channels, as the first step of
 * reopening it, in the one process that serves it and before anything reads its channels. It acts
 * on a conversation with a stream that has an entry and either no channel (all its channels are
 * built) or agent channels and no tree (its tree is built from the stream and those channels,
 * which are never changed: `ExistingChannelsTree`). One with a tree is left as it is, and so is
 * one with nothing to migrate. The originals are never touched: the builders read them and the
 * store adds the set, or the tree, whole or not at all.
 *
 * A failure of any kind does not stop the reopen: it is told to `onProblem` as `pre_channel_failed`
 * and returned, for the stream to say once the conversation is live, and the conversation reopens
 * as it was, with its history and no channels. What a later open does follows from what is left:
 * a conversation that had no channel gets channels of its own from the reopen that failed, and is
 * left alone from then on (removing its `channels/` folder makes the next open migrate it again);
 * one that had agent channels and no tree is looked at again at every open, as `preChannelNeed`
 * reads the listing, so a failure that left no tree (a damaged stream, which refuses that reopen as
 * it always did, or a bulk migration) is tried again and told again, while a reopen that went on
 * through the stream writes a tree of its own, which then counts as one. A tree that is empty or
 * damaged counts as a tree and is never repaired here. A throw after the set was created is never
 * told as a failure. What is told is a kind, a closed reason and counts: never an
 * error's message or cause, which may name a path, and never anything the conversation holds.
 * Answers what it came to (`PreChannelMigration`): a failure with its reason, which a reopen goes
 * on past and a bulk migration counts.
 *
 * With `progress` (a bulk migration's, read by whoever asks how far it is) the phase is `planning`
 * until the builders have planned, then `writing` with the number of channels, and `done` counts
 * the channels written whole; the reopen passes none.
 */
export async function migratePreChannelConversation(params: {
  store: ConversationStore;
  id: ConversationId;
  onProblem?: ((problem: StoredChannelsProblem) => void) | undefined;
  progress?: RunningMigration | undefined;
  /**
   * Run first, inside the same failure handling, by a caller that wants the store's own format
   * chain to have made the conversation current before this migration looks at it (so it finds
   * what the chain left); a refusal or a failure of it is told as the migration's own is.
   */
  beforeLooking?: (() => Promise<unknown>) | undefined;
}): Promise<PreChannelMigration> {
  const { store, id, onProblem, progress, beforeLooking } = params;
  const started = now();
  let set: PreChannelSet | undefined;
  let created: boolean | undefined;
  let treeProblems: readonly BuildProblem[] = [];

  // Only the build and the create are in the `try`: once `createChannels` (or `addChannel`) has
  // answered, the channels exist (or another opener made them) and nothing that follows may be
  // told as a failure.
  try {
    await beforeLooking?.();

    const need = await preChannelNeed({ store, id });

    if (need !== 'needed' && need !== 'tree_needed') return { outcome: need };

    const conversation = await store.get(id);

    if (!conversation) return { outcome: 'nothing_to_migrate' };

    tellProblem({ onProblem, problem: { id, kind: 'pre_channel_started' } });

    if (need === 'tree_needed') {
      const built = await new ExistingChannelsTree({ store, id }).build(conversation);
      const { tree } = built;
      const [channel = tree] = progress
        ? countWrittenChannels({ channels: [tree], progress })
        : [tree];

      treeProblems = built.problems;
      ({ created } = await store.addChannel({ id, channel }));
    } else {
      set = await buildChannelSet({ store, id, conversation });

      const channels = progress
        ? countWrittenChannels({ channels: set.channels, progress })
        : set.channels;

      ({ created } = await store.createChannels({ id, channels }));
    }
  } catch (caughtError) {
    // A conversation refused for the form it is stored in is not opened at all, and what it says is
    // for the caller: it is not a migration that failed.
    if (caughtError instanceof ConversationFormatError) throw refusedForFormat(caughtError);

    // Whatever it was, the conversation still opens as it was: the problem is the record.
    const reason = failureReasonOf(caughtError);

    tellProblem({
      onProblem,
      problem: {
        id,
        kind: 'pre_channel_failed',
        reason,
        durationMs: now() - started,
        problems: problemsFound(set),
      },
    });

    return { outcome: 'failed', reason };
  }

  // `created: false` is another opener's migration (or channels that appeared): nothing to tell.
  if (!created) return { outcome: 'has_channels' };

  if (set) tellMigrated({ id, set, onProblem, durationMs: now() - started });
  else tellTreeAdded({ id, warnings: treeProblems, onProblem, durationMs: now() - started });

  return { outcome: 'migrated' };
}

/** The set `PreChannelBuilder` makes of conversation `id`, from its stream and its main history. */
async function buildChannelSet(params: {
  store: ConversationStore;
  id: ConversationId;
  conversation: StoredConversation;
}): Promise<PreChannelSet> {
  const { store, id, conversation } = params;
  const skipped = new SkippedEntryTally();

  return PreChannelBuilder.build({
    conversation,
    // The plan reads the counts right after its own pass, the first: later passes add to a
    // tally nobody reads again.
    stream: () => store.streamForMigration({ id, onSkipped: (label) => skipped.note(label) }),
    skippedEntries: () => skipped.total,
    skippedByType: () => skipped.counts(),
    history: () => store.userMessagesForMigration(id),
  });
}

/**
 * What conversation `id` needs: nothing, as it has a tree (a conversation with a tree is never read
 * further) or has channels and no stream entry to build a tree from (`has_channels`), or has
 * nothing and no stream entry (`nothing_to_migrate`); all its channels built (`needed`, none yet);
 * or its tree built from its stream and the agent channels it has (`tree_needed`). Only the first
 * entry of the stream is read, so a stream of any size costs the same.
 */
async function preChannelNeed(params: {
  store: ConversationStore;
  id: ConversationId;
}): Promise<'has_channels' | 'nothing_to_migrate' | 'needed' | 'tree_needed'> {
  const { store, id } = params;
  const channels = await store.channels(id);

  if (channels.includes(TREE_CHANNEL_NAME)) return 'has_channels';

  const entries = store.streamForMigration({ id })[Symbol.asyncIterator]();

  try {
    const empty = (await entries.next()).done === true;

    if (empty) return channels.length > 0 ? 'has_channels' : 'nothing_to_migrate';

    return channels.length > 0 ? 'tree_needed' : 'needed';
  } finally {
    // The read is left after its first entry: a reader that is not closed keeps its file open.
    await entries.return?.();
  }
}

/**
 * The channels with a count of those written whole in `progress`, which is `writing` from here: the
 * count is one increment when a channel's entries end, never a call per entry, and nothing
 * the channel holds is kept.
 */
function countWrittenChannels(params: {
  channels: readonly NewChannel[];
  progress: RunningMigration;
}): NewChannel[] {
  const { channels, progress } = params;

  progress.total = channels.length;
  progress.phase = 'writing';

  return channels.map(({ channel, entries }) => ({
    channel,
    entries: countedAtEnd({ entries, progress }),
  }));
}

async function* countedAtEnd(params: {
  entries: AsyncIterable<ChannelEntry>;
  progress: RunningMigration;
}): AsyncGenerator<ChannelEntry> {
  yield* params.entries;
  params.progress.done += 1;
}

/** Tells the app a conversation was migrated, with what the builders counted and how long it took. */
function tellMigrated(params: {
  id: ConversationId;
  set: PreChannelSet;
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
  durationMs: number;
}): void {
  const { id, set, onProblem, durationMs } = params;

  tellProblem({
    onProblem,
    problem: {
      id,
      kind: 'pre_channel_migrated',
      channelCount: set.channels.length,
      ...countsOf(set),
      durationMs,
    },
  });
}

/**
 * Tells the app a conversation that had agent channels was given its tree: one channel, and none of
 * the builders' counts (the tree is made from the sessions the stream names, not planned from it),
 * only `warnings`: the agent channels the tree could not read, as a count.
 */
function tellTreeAdded(params: {
  id: ConversationId;
  warnings: readonly BuildProblem[];
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
  durationMs: number;
}): void {
  const { id, warnings, onProblem, durationMs } = params;

  tellProblem({
    onProblem,
    problem: {
      id,
      kind: 'pre_channel_migrated',
      channelCount: 1,
      windowJoined: 0,
      unjoinedPrompts: 0,
      lostNodes: 0,
      warnings,
      durationMs,
    },
  });
}

/**
 * What the builders counted. The set is already committed, so a report that throws is not a
 * failure: the log is still told of the migration, with no counts (all zero, no warnings).
 */
function countsOf(
  set: PreChannelSet,
): Pick<PreChannelCounts, 'windowJoined' | 'unjoinedPrompts' | 'lostNodes' | 'warnings'> {
  try {
    const report = set.report();

    return {
      windowJoined: report.windowJoined,
      unjoinedPrompts: report.unjoinedPrompts,
      lostNodes: report.lostNodes,
      warnings: report.problems.filter(({ kind }) => isWarning(kind)),
    };
  } catch (caughtError) {
    // The fallback is the migrated log without counts; what was thrown is never told.
    thrownName(caughtError);

    return { windowJoined: 0, unjoinedPrompts: 0, lostNodes: 0, warnings: [] };
  }
}

function isWarning(kind: BuildProblem['kind']): boolean {
  return WARNING_PROBLEMS.some((warning) => warning === kind);
}

/** What the builders had counted when the migration failed; none before they had a report. */
function problemsFound(set: PreChannelSet | undefined): readonly BuildProblem[] {
  if (!set) return [];

  try {
    return set.report().problems;
  } catch (caughtError) {
    // A report that throws must not escape the catch that is reporting: no counts, then.
    thrownName(caughtError);

    return [];
  }
}

/** The closed reason a failure is told by: never its message or its cause. */
function failureReasonOf(caughtError: unknown): PreChannelFailureReason {
  if (caughtError instanceof PreChannelError || caughtError instanceof StoreError) {
    return caughtError.reason;
  }

  return 'unexpected';
}
