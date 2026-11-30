import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentChannelMigration } from '@sheavly/runtime/migration/agent-channel-migration.service';
import {
  copyChannels,
  copyOf,
  earlierConversation,
  logIn,
  normalizedState,
  storedState,
} from '@sheavly/runtime/testing/earlier-conversation.fake';
import { conversationId } from '@sheavly/runtime/testing/stored-conversation.fake';
import {
  failAt,
  filesOf,
  openConversation,
  snapshotOf,
} from '../../testing/channel-migration.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import type { MigrationStepHook } from '../channel-migration.types.js';
import type { ConversationChannels } from '../conversation-channels.service.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('agent-channel-migration-');
const id = conversationId;
const MARKER = 'channels.migrating.json';

/** What the migration needs of the channels of the conversation in one folder, with a hook for a step. */
const viewOf = (params: { channels: ConversationChannels; step?: MigrationStepHook }) => ({
  channel: ({ channel }: { channel: string }) => params.channels.logOf(channel),
  channels: () => params.channels.names(),
  migrateChannels: () => params.channels.migrations(params.step ? { step: params.step } : {}),
});

/**
 * An earlier-form conversation made by the earlier-form test writer in memory, and what migrating a copy of it
 * in memory leaves: the reference a store of files must end in too, ids apart.
 */
async function reference() {
  const world = await earlierConversation();
  const copy = await copyOf(world.store);

  await new AgentChannelMigration({ store: copy, id }).run();

  return { world, migrated: normalizedState(await storedState({ store: copy })) };
}

describe('migrating the channels of a conversation stored in files', () => {
  it('ends as the same migration in memory does, keeps the originals, and finds nothing the second time', async () => {
    const { world, migrated } = await reference();
    const store = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });

    await copyChannels({ from: world.store, to: store });

    const result = await new AgentChannelMigration({ store, id }).run();

    expect(result.migrated).toHaveLength(3);
    expect(normalizedState(await storedState({ store }))).toEqual(migrated);
    expect(
      (await filesOf(temp.path())).filter((file) => file.includes('before-items')),
    ).toHaveLength(4);

    const settled = await snapshotOf(temp.path());
    const again = await new AgentChannelMigration({ store, id }).run();

    expect(again.migrated).toEqual([]);
    expect(again.redone).toBe(false);
    expect(await snapshotOf(temp.path())).toEqual(settled);
  });

  it('is redone after a failure that leaves the marker, and ends as a clean run does', async () => {
    const { world, migrated } = await reference();
    const folder = path.join(temp.path(), 'conversation');
    const dying = openConversation({ folder });

    await copyChannels({ from: world.store, to: viewOf({ channels: dying }) });

    // The process fails as it moves an original, once the marker is made.
    await expect(
      new AgentChannelMigration({
        store: viewOf({ channels: dying, step: failAt({ step: 'rename_temp' }) }),
        id,
      }).run(),
    ).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(await filesOf(folder)).toContain(MARKER);

    const restarted = viewOf({ channels: openConversation({ folder }) });
    const redone = await new AgentChannelMigration({ store: restarted, id }).run();
    const state = await storedState({ store: restarted });

    expect(redone.redone).toBe(true);
    expect(redone.migrated).toHaveLength(3);
    expect(normalizedState(state)).toEqual(migrated);
    expect(await filesOf(folder)).not.toContain(MARKER);
    expect(logIn({ state, channel: 'tree' })).toHaveLength(1);
  });
});
