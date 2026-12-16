import type { ConversationFiles, FormatStep, StepContext } from '@sheavly/core/store/format.types';
import type { ChannelEntry, NewChannel } from '@sheavly/core/store/store.types';
import { ExistingChannelsTree } from '../../migration/pre-channel/pre-channel-existing.service.js';
import type { ExistingTreeSource } from '../../migration/pre-channel/pre-channel-existing.types.js';
import { strictStreamEntries } from '../stream-to-channels/stream-form-lines.helper.js';
import { TREE_FOR_CHANNELS_NAME } from './tree-for-channels.constants.js';
import { hasTree, holdsTree, lacksTreeItCouldHave } from './tree-for-channels-state.helper.js';

/**
 * The step from version 1 to version 2: a conversation that has channels, a stream with an entry
 * and no tree channel is given its tree. It is what the host's reopen and `sheavly conversations
 * migrate` have always done for such a conversation (`ExistingChannelsTree`, written with
 * `addChannel`), run as the second step of the format chain. Version 2 reads "has a tree channel, or
 * has no stream to make one from".
 *
 * FREEZE ON DEMAND, as the stream to channels step: this WRAPS the live `ExistingChannelsTree`
 * rather than copying it (it and the tree entry writers it uses are some ten files). Two pins make
 * a change to what it writes fail exactly here: a hash of this folder's content and a golden output
 * of the step on its fixture. The change that next touches the tree builder copies it into this
 * folder first and updates the pins for the copy. What this folder already holds frozen is the form
 * its check reads (`tree-for-channels-written.validator.ts`). The old stream it builds the tree
 * from is read with the frozen readers of the stream to channels step's folder (`stream-form-*`),
 * which hold that form for both steps: the pin of that folder is the one that fails when they change.
 *
 * WHAT THE HASH PINS. The content hash covers only the files of this folder, not the builder the
 * step wraps: a change to `ExistingChannelsTree` does not move it. The guard for the builder is the
 * golden test on the fixture; the hash guards the folder.
 *
 * Which agent channels the builder reads is its own business (it reads the first entry of each, in
 * the event form and the item form alike), so the step does not depend on the order of the item
 * model step that comes after it.
 */
export class TreeForChannelsStep implements FormatStep {
  readonly name = TREE_FOR_CHANNELS_NAME;
  readonly from = 1;
  readonly to = 2;

  /**
   * True only for a conversation with channels, no tree and a stream with an entry. A conversation
   * with no readable index entry is not built for either, so it is left unstamped and asked again.
   * A tree that is there, and a conversation with no channel or no stream entry, are not this
   * form: `satisfied` tells the first from the others.
   */
  async applies(files: ConversationFiles): Promise<boolean> {
    return (await lacksTreeItCouldHave(files)) && (await files.conversation()) !== undefined;
  }

  /**
   * The work is already done when a tree is there, whoever made it: the stream to channels step
   * writes one with the channels, and an earlier release of the old path wrote many. A conversation
   * with no stream entry to build one from is NOT satisfied: nothing is made, so no version is
   * stamped for it.
   */
  async satisfied(files: ConversationFiles): Promise<boolean> {
    return hasTree(files);
  }

  async run(params: { files: ConversationFiles; context: StepContext }): Promise<void> {
    const { files, context } = params;
    const tree = await builtTree(files);

    // `applies` said there was an index entry; one that went in between leaves nothing for `verify` to pass.
    if (!tree) return;

    context.progress({ done: 0, total: 1 });
    await files.addChannel({
      channel: tree.channel,
      entries: countedAtEnd({ entries: tree.entries, context }),
    });
  }

  async verify(files: ConversationFiles): Promise<boolean> {
    return holdsTree(files);
  }
}

/** The tree `ExistingChannelsTree` builds for the conversation, none when it has no index entry. */
async function builtTree(files: ConversationFiles): Promise<NewChannel | undefined> {
  const conversation = await files.conversation();

  if (!conversation) return undefined;

  const built = await new ExistingChannelsTree({ store: sourceOf(files), id: files.id }).build(
    conversation,
  );

  return built.tree;
}

/** What `ExistingChannelsTree` reads, taken from the conversation's files and nothing else. */
function sourceOf(files: ConversationFiles): ExistingTreeSource {
  return {
    stream: () => strictStreamEntries(files),
    channels: async () => files.channels(),
    channel: ({ channel }) => ({ read: () => files.readChannel(channel) }),
  };
}

/** The tree's entries, telling `context` that its one channel is done when they end. */
async function* countedAtEnd(params: {
  entries: AsyncIterable<ChannelEntry>;
  context: StepContext;
}): AsyncGenerator<ChannelEntry> {
  yield* params.entries;
  params.context.progress({ done: 1, total: 1 });
}
