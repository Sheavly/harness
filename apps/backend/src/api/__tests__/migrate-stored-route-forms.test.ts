import { appendFile, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useReopenedPreChannel } from '../../testing/reopened-pre-channel.fake.js';

// `POST /stored-conversations/{id}/migrate` makes the conversation current through the store (the
// format chain) and answers as it always did: `migrated` only for a conversation the chain gave its
// channels or its tree, and `has_channels` for one it only brought up to date or found current. Each
// form below is the conversation a first process migrated, put back into an earlier form on disk,
// and migrated by a process that has loaded nothing.

const reopening = useReopenedPreChannel();

/**
 * A conversation migrated once. `next` is a process that has not opened it, over the same folders,
 * and `migrate` asks that process to migrate it.
 */
async function migratedConversation() {
  const { world, backend } = await reopening.unopened({ oldest: false });

  expect(await backend.client.call('migrateStoredConversation', { id: world.id })).toEqual({
    outcome: 'migrated',
  });

  const channels = path.join(world.conversation, 'channels');
  const file = (name: string) => path.join(world.conversation, name);
  const next = () => reopening.backendOn(world);
  const migrate = async () => next().client.call('migrateStoredConversation', { id: world.id });

  return { world, channels, file, next, migrate };
}

const versionOf = async (file: string): Promise<unknown> =>
  JSON.parse(await readFile(file, 'utf8'));

describe('POST /stored-conversations/:id/migrate for a conversation in an earlier form', () => {
  it('answers migrated for channels that have no tree, which the chain builds from the stream', async () => {
    const { channels, file, migrate } = await migratedConversation();

    await rm(path.join(channels, 'tree.jsonl'));
    await rm(file('format.json'));

    expect(await migrate()).toEqual({ outcome: 'migrated' });
    expect(await readdir(channels)).toContain('tree.jsonl');
    expect(await versionOf(file('format.json'))).toEqual({ version: 5 });
  });

  it('answers has_channels for a conversation with no version file whose channels and tree are there', async () => {
    const { file, migrate } = await migratedConversation();

    await rm(file('format.json'));

    expect(await migrate()).toEqual({ outcome: 'has_channels' });
    expect(await versionOf(file('format.json'))).toEqual({ version: 5 });
  });

  it('answers has_channels for an old index, which the chain renames in place', async () => {
    const { file, migrate } = await migratedConversation();
    const current = await readFile(file('index.json'), 'utf8');

    await writeFile(file('format.json'), '{"version":3}');
    await writeFile(file('index.json'), current.replace('"effort"', '"mode"'));

    expect(await migrate()).toEqual({ outcome: 'has_channels' });
    expect(await readFile(file('index.json'), 'utf8')).toBe(current);
    expect(await versionOf(file('format.json'))).toEqual({ version: 5 });
  });

  it('answers has_channels for a history with an old notice shape, which the chain rewrites and keeps the old bytes of', async () => {
    const { world, file, migrate } = await migratedConversation();
    const lines = (await readFile(file('history.jsonl'), 'utf8')).split('\n').filter(Boolean);
    const oldNotice = {
      seq: lines.length,
      entry: {
        role: 'notice',
        notice: {
          kind: 'task-finished',
          task: {
            id: 'task-7',
            command: 'make',
            description: 'build',
            status: 'completed',
            startedAt: 10,
            endedAt: 20,
            exitCode: 0,
            output: 'built',
          },
          context: { reason: 'waiting', startedAt: 10, durationMs: 10, userMessagesSinceStart: 0 },
        },
        at: 30,
      },
    };

    await writeFile(file('format.json'), '{"version":4}');
    await appendFile(file('history.jsonl'), `${JSON.stringify(oldNotice)}\n`);

    expect(await migrate()).toEqual({ outcome: 'has_channels' });
    expect(await versionOf(file('format.json'))).toEqual({ version: 5 });
    expect((await readdir(world.conversation)).some((name) => name.endsWith('.before-5'))).toBe(
      true,
    );
  });

  it('answers has_channels for a conversation that is current, and changes nothing', async () => {
    const { world, file, next, migrate } = await migratedConversation();
    const before = await readFile(file('history.jsonl'), 'utf8');

    expect(await migrate()).toEqual({ outcome: 'has_channels' });
    expect(await readFile(file('history.jsonl'), 'utf8')).toBe(before);
    expect(await next().client.call('getStoredConversationMigration', { id: world.id })).toEqual({
      state: 'idle',
    });
  });

  it('refuses a conversation whose version file cannot be read, with the refusal’s status, and changes nothing', async () => {
    const { world, file, next } = await migratedConversation();

    await writeFile(file('format.json'), 'garbage');

    const response = await next().call(`/stored-conversations/${world.id}/migrate`, {
      method: 'POST',
    });

    expect(response.status).toBe(507);
    expect(await readFile(file('format.json'), 'utf8')).toBe('garbage');
  });
});

describe('POST /stored-conversations/:id/migrate for a stream with no index', () => {
  it('is not found, as it was before the chain ran first, and writes no channels', async () => {
    const { world, backend } = await reopening.unopened({ oldest: false });

    await rm(path.join(world.conversation, 'index.json'));

    const response = await backend.call(`/stored-conversations/${world.id}/migrate`, {
      method: 'POST',
    });

    expect(response.status).toBe(404);
    expect(await readdir(world.conversation)).not.toContain('channels');
  });
});
