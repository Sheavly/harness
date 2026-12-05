import { now } from '@sheavly/core/clock/clock.helper';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry, ConversationStore, NewChannel } from '@sheavly/core/store/store.types';
import { PreChannelError } from '@sheavly/runtime/errors/pre-channel.errors';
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
import { thrownName } from './conversations.utils.js';
import { tellProblem } from './lifecycle.helper.js';

/**
 * Gives a conversation stored before the channel layout its channels, as the first step of
 * reopening it, in the one process that serves it and before anything reads its channels. It acts
 * only on a conversation that has no channel and a stream with an entry: one with channels (a
 * mixed one too) is left as it is, and so is one with nothing to migrate. The originals are never
 * touched: the builders read them and the store adds the set whole or not at all.
 *
 * A failure of any kind does not stop the reopen: it is told to `onProblem` as `pre_channel_failed`
 * and returned, for the stream to say once the conversation is live, and the conversation reopens
 * as it was, with its history and no channels. It is not tried again: the reopen that failed
 * writes its own channels, and a later open leaves a conversation that has channels alone;
 * removing the conversation's `channels/` folder makes the next open migrate it again. (The
 * earlier-form channel migration does retry a transient failure, since its conversation already
 * has channels that it can leave in the earlier form; this one cannot.) A throw after the set was
 * created is never told as a failure. What is told is a kind, a closed reason and counts: never an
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
}): Promise<PreChannelMigration> {
  const { store, id, onProblem, progress } = params;
  const started = now();
  let set: PreChannelSet | undefined;
  let created: boolean | undefined;

  // Only the build and the create are in the `try`: once `createChannels` has answered, the set
  // exists (or another opener made it) and nothing that follows may be told as a failure.
  try {
    const need = await preChannelNeed({ store, id });

    if (need !== 'needed') return { outcome: need };

    const conversation = await store.get(id);

    if (!conversation) return { outcome: 'nothing_to_migrate' };

    tellProblem({ onProblem, problem: { id, kind: 'pre_channel_started' } });
    const skipped = new SkippedEntryTally();

    set = await PreChannelBuilder.build({
      conversation,
      // The plan reads the counts right after its own pass, the first: later passes add to a
      // tally nobody reads again.
      stream: () => store.streamForMigration({ id, onSkipped: (label) => skipped.note(label) }),
      skippedEntries: () => skipped.total,
      skippedByType: () => skipped.counts(),
      history: () => store.userMessagesForMigration(id),
    });

    const channels = progress
      ? countWrittenChannels({ channels: set.channels, progress })
      : set.channels;

    ({ created } = await store.createChannels({ id, channels }));
  } catch (caughtError) {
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
  if (!set || !created) return { outcome: 'has_channels' };

  tellMigrated({ id, set, onProblem, durationMs: now() - started });

  return { outcome: 'migrated' };
}

/**
 * Whether conversation `id` has channels already, has no stream entry to build them from, or needs
 * them built. Only the first entry is read, so a stream of any size costs the same.
 */
async function preChannelNeed(params: {
  store: ConversationStore;
  id: ConversationId;
}): Promise<'has_channels' | 'nothing_to_migrate' | 'needed'> {
  const { store, id } = params;

  if ((await store.channels(id)).length > 0) return 'has_channels';

  const entries = store.streamForMigration({ id })[Symbol.asyncIterator]();

  try {
    return (await entries.next()).done ? 'nothing_to_migrate' : 'needed';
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
