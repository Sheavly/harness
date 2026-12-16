import type { ConversationFiles, FormatStep, StepContext } from '@sheavly/core/store/format.types';
import type { ChannelEntry, NewChannel } from '@sheavly/core/store/store.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { PreChannelBuilder } from '../../migration/pre-channel/pre-channel-builder.service.js';
import type { PreChannelSet } from '../../migration/pre-channel/pre-channel-report.types.js';
import { SkippedEntryTally } from '../../migration/pre-channel/pre-channel-skipped.service.js';
import { STREAM_TO_CHANNELS_NAME } from './stream-to-channels.constants.js';
import { userMessageRecords } from './stream-form-history.helper.js';
import { migrationStreamEntries } from './stream-form-lines.helper.js';
import { holdsStreamToChannelsResult, streamHasEntry } from './stream-to-channels-verify.helper.js';

/**
 * The step from version 0 to version 1: a conversation stored as a stream (`stream.jsonl`) is
 * given the channels and the tree of the channel layout. It is what the host's reopen and
 * `sheavly conversations migrate` have always done, run as the first step of the format chain.
 *
 * FREEZE ON DEMAND. A step is meant to hold its own frozen copy of the code that reads and writes
 * the form it moves, so that a later change to the live code cannot change what an old step does.
 * Copying `PreChannelBuilder` (some thirty files) now would double the code with nothing yet to
 * protect from, so this step WRAPS it: it runs the live builder, and two pins make any change to
 * what that builder writes fail exactly here: a hash of this folder's content and a golden output
 * of the step on its fixture (`__tests__`). The change that next touches the builder (or the
 * entry writers it uses) is the one that copies it into this folder first, keeps the copy as it
 * was, and updates the pins for the copy; until then a failing pin is the signal that the copy is
 * due. What this folder already holds frozen is the form it READS (the old stream: its schema, the
 * mappings of the shapes older releases wrote, the readers over the port's `readTextLines`, and
 * the reader of the oldest `history.json`: the `stream-form-*` files) and the small form it WRITES
 * that the check reads (`stream-to-channels-written.validator.ts`). The step that follows it
 * (`tree-for-channels`) reads the same stream with the same files.
 *
 * `run` is idempotent: the set is created whole in one step and only when the conversation has no
 * channel (`createChannels` answers `created: false` otherwise, as when a crash left the set in
 * place), so a run cut short anywhere is run again from the start. `applies` is false for a
 * conversation with no index entry or no entry in its stream, which the runner leaves unstamped.
 * `verify` reads what `run` made.
 *
 * WHAT THE HASH PINS. The content hash covers only the files of this folder, not the builder the
 * step wraps: a change to `PreChannelBuilder` does not move it. The guard for the builder is the
 * golden test on the fixture, which fails when what the step writes changes; the hash guards the
 * folder.
 */
export class StreamToChannelsStep implements FormatStep {
  readonly name = STREAM_TO_CHANNELS_NAME;
  readonly from = 0;
  readonly to = 1;

  /**
   * Whether there is a conversation to build and something to build it from. It answers before the
   * stream is read past its first entry. A conversation with no readable index entry (a partial
   * restore, or an index that is damaged for now) or a stream with no entry is NOT stamped:
   * stamping it version 1 would end the retries for good, though the index may come back. It
   * stays at version 0 and is asked again at each access, which costs a read of the index and of
   * one stream line; a stream with no entry at all (a lone torn line) never leaves version 0, and
   * that costs the same and nothing else.
   */
  async applies(files: ConversationFiles): Promise<boolean> {
    return (await files.conversation()) !== undefined && (await streamHasEntry(files));
  }

  async run(params: { files: ConversationFiles; context: StepContext }): Promise<void> {
    const { files, context } = params;
    const conversation = await files.conversation();

    // `applies` said there was one; an index that went in between leaves nothing for `verify` to pass.
    if (!conversation) return;

    const set = await buildSet({ files, conversation });

    context.progress({ done: 0, total: set.channels.length });
    await files.createChannels(countedAtEnd({ channels: set.channels, context }));
  }

  async verify(files: ConversationFiles): Promise<boolean> {
    return holdsStreamToChannelsResult(files);
  }
}

/** The set `PreChannelBuilder` makes of the conversation, from its stream and its main history. */
async function buildSet(params: {
  files: ConversationFiles;
  conversation: StoredConversation;
}): Promise<PreChannelSet> {
  const { files, conversation } = params;
  const skipped = new SkippedEntryTally();

  return PreChannelBuilder.build({
    conversation,
    // The plan reads the counts right after its own pass, the first: later passes add to a
    // tally nobody reads again.
    stream: () => migrationStreamEntries({ files, onSkipped: (label) => skipped.note(label) }),
    skippedEntries: () => skipped.total,
    skippedByType: () => skipped.counts(),
    history: () => userMessageRecords(files),
  });
}

/**
 * The channels, each telling `context` that it is done when its entries end: one count per channel
 * and never one per entry, and nothing the channel holds is kept.
 */
function countedAtEnd(params: {
  channels: readonly NewChannel[];
  context: StepContext;
}): NewChannel[] {
  const { channels, context } = params;
  let done = 0;

  async function* counted(entries: AsyncIterable<ChannelEntry>): AsyncGenerator<ChannelEntry> {
    yield* entries;
    done += 1;
    context.progress({ done, total: channels.length });
  }

  return channels.map(({ channel, entries }) => ({ channel, entries: counted(entries) }));
}
