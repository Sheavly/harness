import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles, FormatStep, StepContext } from '@sheavly/core/store/format.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { AgentChannelMigration } from '../../migration/agent-channel-migration.service.js';
import { ITEM_MODEL_FOR_AGENT_CHANNELS_NAME } from './item-model-for-agent-channels.constants.js';
import {
  forgetKeptFailure,
  hasTree,
  migrationStoreOf,
  scanAgentChannels,
  startsInItemForm,
} from './item-model-for-agent-channels-state.helper.js';

/**
 * The step from version 2 to version 3: the agent channels of a conversation that has a tree are
 * moved from the earlier form (loop events, no `format` on the `opened` entry) to the item form,
 * in place, with the originals kept in `channels.before-items`. It is what the host's reopen has
 * always done (`AgentChannelMigration`, with its marker `channels.migrating.json` and its record of
 * unreadable channels `channels.unreadable.json`), run as the third step of the format chain.
 * Version 3 reads "every agent channel is in the item form, except the ones the conversation's
 * record of unreadable channels names, and the ones held back with them".
 *
 * AN UNREADABLE CHANNEL DOES NOT STOP THE STEP. The migration is partial by design: a channel it
 * cannot read (a damaged or out-of-order log, an entry that is not an entry, a read the store
 * failed) stays in the earlier form, is named in the record, and holds back the readable channels
 * linked to it (they would be renumbered by its repair); the conversation opens all the same, as
 * the readers of the earlier form take both. Under "a failed upgrade refuses to open" a step that
 * threw for one corrupt channel would make that conversation unopenable, so the step finishes: it
 * converts what it can read, the record names what it could not (counts and names, no stored
 * text), and the version advances. What still reads the earlier form until the last layer
 * decides: the item form's readers of agent channels (`item-entry.utils`, the restore of a
 * session), the tree's reading of an agent channel's `opened` entry, and the repair of lost channels.
 *
 * What does refuse the open is what the framework refuses for: the replacement itself failing (a
 * quota, a failing disk, a marker whose originals cannot be found, an invalid log), which leaves
 * the conversation in the earlier form or `unfinished`, so the next run resumes from the originals,
 * and is remembered by the framework (`upgrade_failed`, `step_check_failed`).
 *
 * FREEZE ON DEMAND, as the steps before it: this WRAPS the live `AgentChannelMigration` rather than
 * copying it (the transform and its helpers are some ten files). Two pins make a change to what it
 * writes fail exactly here: a hash of this folder's content and a golden output of the step on its
 * fixture. The change that next touches the transform copies it into this folder first and updates
 * the pins for the copy. What this folder holds frozen is what it reads of the forms
 * (`item-model-for-agent-channels-forms.validator.ts`).
 *
 * WHAT THE HASH PINS. The content hash covers only the files of this folder, not the migration the
 * step wraps: a change to `AgentChannelMigration` does not move it. The guard for the migration is
 * the golden test on the fixture; the hash guards the folder.
 *
 * ONLY A CONVERSATION THE CHAIN REACHES. A conversation stuck at an earlier step (an empty stream,
 * no index) never reaches this one, and its event-form agent channels are converted by the old
 * path at reopen, which stays until the last layer.
 */
export class ItemModelForAgentChannelsStep implements FormatStep {
  readonly name = ITEM_MODEL_FOR_AGENT_CHANNELS_NAME;
  readonly from = 2;
  readonly to = 3;
  /**
   * The channels each conversation's last run changed, from `run` to `verify` of the same run:
   * which readable channels the migration held back is its own result and is not on disk. One
   * process serves a home and a conversation is upgraded by one caller at a time. A run whose own
   * code threw sets nothing; one whose hook between `run` and `verify` threw leaves its entry, one
   * small record per conversation that the next run of that conversation replaces.
   */
  readonly #changed = new Map<
    ConversationId,
    { converted: readonly string[]; rewritten: readonly string[] }
  >();

  /**
   * True for a conversation whose migration was cut short (the marker is there: it is finished from
   * the originals), and for one with a tree and an agent channel in the earlier form that the record
   * does not name. A conversation with no tree is not this form yet (it stays where it is and is
   * asked again), and one whose earlier-form channels are all named by the record has nothing left
   * the step can convert: `satisfied`.
   */
  async applies(files: ConversationFiles): Promise<boolean> {
    if (await files.migrateChannels().unfinished()) return true;

    return (await hasTree(files)) && (await scanAgentChannels(files)).due;
  }

  /**
   * The work is already done when `applies` said no and there is a tree: every agent channel is in
   * the item form, or the record names the rest. A conversation with no tree is NOT satisfied:
   * nothing says its channels are of the item form, so no version is stamped for it. Nor is one
   * whose channel head could not be read because the disk refused it: that says nothing about the
   * channel, so it is asked again. A head that is damaged or empty is not one of those: the old
   * path leaves such a channel alone and does not name it, and so does this step.
   */
  async satisfied(files: ConversationFiles): Promise<boolean> {
    return (await hasTree(files)) && !(await scanAgentChannels(files)).headFailed;
  }

  async run({ files, context }: { files: ConversationFiles; context: StepContext }): Promise<void> {
    await forgetKeptFailure(files);

    const result = await new AgentChannelMigration({
      store: migrationStoreOf(files),
      id: files.id,
    }).run();

    // The kept failure was just dropped: a run that still found one tried nothing, and nothing converted must not read as done.
    if (result.skippedAfterFailure) {
      throw new StoreError({
        reason: 'failed',
        message: 'The agent channels were not tried: an earlier failure is still kept',
      });
    }

    // Last, after the one call that can throw: a run that threw leaves nothing for `verify` to find.
    context.progress({ done: result.migrated.length, total: result.migrated.length });
    this.#changed.set(files.id, { converted: result.migrated, rewritten: result.rewritten });
  }

  /**
   * Every channel this run converted starts in the item form, every channel it changed (those and
   * the children whose `spawnedAt` it moved) has its original kept, and no replacement is left
   * unfinished. A channel the run left in the earlier form is not checked: it is the record's, or
   * held back with one.
   */
  async verify(files: ConversationFiles): Promise<boolean> {
    const { converted = [], rewritten = [] } = this.#changed.get(files.id) ?? {};
    const migrations = files.migrateChannels();

    this.#changed.delete(files.id);

    if (await migrations.unfinished()) return false;

    const kept = new Set(await migrations.originals());

    for (const channel of [...converted, ...rewritten]) {
      if (!kept.has(channel)) return false;
    }

    for (const channel of converted) {
      if (!(await startsInItemForm({ files, channel }))) return false;
    }

    return true;
  }
}
