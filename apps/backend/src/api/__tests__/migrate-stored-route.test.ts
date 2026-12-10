import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useReopenedPreChannel } from '../../testing/reopened-pre-channel.fake.js';

// A conversation stored before the channel layout is given its channels by `POST
// /stored-conversations/{id}/migrate`, over the real file store, and nothing else of it changes.

const UNKNOWN = '00000000-0000-4000-8000-0000000000ff';

const reopening = useReopenedPreChannel();

/** The history file each form keeps, by whether it is the oldest. */
const ORIGINAL_HISTORY: Record<string, string> = {
  false: 'history.jsonl',
  true: 'history.json',
};

const FORMS = [
  { form: 'the release before the channel layout', oldest: false },
  { form: 'the oldest release (history.json, kindless tasks)', oldest: true },
];

/** Every file of a conversation but its channels, by path, with a hash of what it holds. */
async function originalsOf(conversation: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};

  for (const entry of await readdir(conversation, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const relative = path.relative(conversation, file);

    // The conversation's log is the app's record of the migration, which it adds to, and
    // `format.json` is what the format chain stamps after the channels.
    const added = ['log.jsonl', 'format.json'].includes(relative);

    if (!entry.isFile() || relative.startsWith('channels') || added) continue;

    found[relative] = createHash('sha256')
      .update(await readFile(file))
      .digest('hex');
  }

  return found;
}

describe.each(FORMS)('POST /stored-conversations/:id/migrate for $form', ({ oldest }) => {
  it('gives the conversation its channels and leaves every other file as it was', async () => {
    const { world, backend } = await reopening.unopened({ oldest });
    const before = await originalsOf(world.conversation);
    const indexFile = path.join(world.conversation, 'index.json');
    const indexBefore = await readFile(indexFile, 'utf8');
    const { id } = world;

    // The hash covers the index (so `updatedAt`), the stream, the history and the outputs.
    expect(Object.keys(before)).toEqual(
      expect.arrayContaining(['index.json', 'stream.jsonl', ORIGINAL_HISTORY[String(oldest)]]),
    );
    expect(Object.keys(before).some((file) => file.startsWith('outputs'))).toBe(!oldest);
    expect(indexBefore).toContain('"mode"');
    expect(await backend.client.call('migrateStoredConversation', { id })).toEqual({
      outcome: 'migrated',
    });

    const { 'index.json': _index, ...others } = await originalsOf(world.conversation);
    const { 'index.json': _oldIndex, ...othersBefore } = before;

    expect(others).toEqual(othersBefore);
    // The index the release before `effort` wrote holds `mode`: the chain renames that key in
    // place and keeps every other field, `updatedAt` included.
    expect(await readFile(indexFile, 'utf8')).toBe(indexBefore.replace('"mode"', '"effort"'));
    expect(await readdir(path.join(world.conversation, 'channels'))).not.toEqual([]);
    expect(await readFile(path.join(world.conversation, 'log.jsonl'), 'utf8')).toContain(
      'conversation.format_upgraded',
    );
    expect(
      JSON.parse(await readFile(path.join(world.conversation, 'format.json'), 'utf8')),
    ).toEqual({ version: 4 });
    expect((await backend.client.call('listConversations', {})).conversations).toEqual([]);
    expect(await backend.client.call('migrateStoredConversation', { id })).toEqual({
      outcome: 'has_channels',
    });
    expect(await backend.client.call('getStoredConversationMigration', { id })).toEqual({
      state: 'idle',
    });
  });

  it('migrates a conversation whose channels folder is there but empty, as a reopen would', async () => {
    const { world, backend } = await reopening.unopened({ oldest });
    const { id } = world;

    await mkdir(path.join(world.conversation, 'channels'));

    expect(await backend.client.call('migrateStoredConversation', { id })).toEqual({
      outcome: 'migrated',
    });
    expect(await readdir(path.join(world.conversation, 'channels'))).not.toEqual([]);
  });

  it('serves the migrated conversation after a reopen, which migrates nothing more', async () => {
    const { world, backend } = await reopening.unopened({ oldest });
    const { id } = world;

    await backend.client.call('migrateStoredConversation', { id });
    await backend.client.call('reopenConversation', { id });

    const { nodes } = await backend.client.call('getTree', { id });

    expect(nodes.map((node) => node.kind).toSorted()).toEqual([
      'agent',
      'agent',
      'agent',
      'command',
    ]);
  });

  it('refuses a live conversation as a conflict, and answers an unknown one as not_found', async () => {
    const { world, backend } = await reopening.unopened({ oldest });
    const { id } = world;

    await backend.client.call('reopenConversation', { id });
    await expect(backend.client.call('migrateStoredConversation', { id })).rejects.toMatchObject({
      status: 409,
      code: 'conversation_live',
    });

    const asks = [
      { method: 'POST', target: UNKNOWN },
      { method: 'GET', target: UNKNOWN },
      { method: 'POST', target: 'not-an-id' },
    ];

    for (const { method, target } of asks) {
      const response = await backend.call(`/stored-conversations/${target}/migrate`, { method });

      expect(response.status, `${method} ${target}`).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
    }
  });
});
