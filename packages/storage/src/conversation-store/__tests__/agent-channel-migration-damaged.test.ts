import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentChannelMigration } from '@sheavly/runtime/migration/agent-channel-migration.service';
import {
  copyChannels,
  earlierConversation,
} from '@sheavly/runtime/testing/earlier-conversation.fake';
import { conversationId } from '@sheavly/runtime/testing/stored-conversation.fake';
import { filesOf, snapshotOf } from '../../testing/channel-migration.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('agent-channel-migration-damaged-');
const id = conversationId;

/** Replaces the third line of the file of `channel` with text that is not JSON. */
async function breakMiddleLine(params: { folder: string; channel: string }) {
  const files = await filesOf(params.folder);
  const file = files.find(
    (name) => name.includes(params.channel) && !name.includes('before-items'),
  );

  if (!file) throw new Error(`No file of ${params.channel}`);

  const lines = (await readFile(path.join(params.folder, file), 'utf8')).split('\n');

  lines[2] = 'this line is not JSON';
  await writeFile(path.join(params.folder, file), lines.join('\n'));
}

describe('migrating a conversation stored in files whose sub-agent log is broken in the middle', () => {
  it('resolves, reports the channel, and replaces nothing of its tree', async () => {
    const world = await earlierConversation();
    const first = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });

    await copyChannels({ from: world.store, to: first });
    await breakMiddleLine({ folder: temp.path(), channel: world.channels.reader });

    // A new process, as the next open is: nothing of the logs is kept in memory.
    const store = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });
    const before = await snapshotOf(temp.path());
    const result = await new AgentChannelMigration({ store, id }).run();
    const after = await snapshotOf(temp.path());

    expect(result.migrated).toEqual([]);
    expect(result.redone).toBe(false);
    expect(result.unreadable).toContainEqual({
      channel: world.channels.reader,
      reason: 'store_read',
    });
    expect(result.unreadable.map(({ channel }) => channel).toSorted()).toEqual(
      [world.channels.main, world.channels.reader, world.channels.writer, world.channels.command]
        .filter((channel) => channel !== '')
        .toSorted(),
    );
    expect(
      result.unreadable
        .filter(({ channel }) => channel !== world.channels.reader)
        .every(({ reason }) => reason === 'linked_unreadable'),
    ).toBe(true);
    // The logs are byte for byte as they were: only the record of what is unreadable is new.
    for (const [name, content] of Object.entries(before)) expect(after[name]).toBe(content);

    const files = await filesOf(temp.path());

    expect(files.filter((name) => name.includes('.replace'))).toEqual([]);
    expect(files.filter((name) => name.includes('before-items'))).toEqual([]);
    expect(files).not.toContain('channels.migrating.json');
    expect(await store.migrateChannels(id).pending()).toEqual([]);
  });
});
