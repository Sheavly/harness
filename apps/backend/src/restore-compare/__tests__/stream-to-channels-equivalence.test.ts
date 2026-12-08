import { cp, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Conversations } from '@sheavly/host/conversations/conversations.service';
import { FormatWatch } from '@sheavly/host/conversations/format-watch.service';
import { migratePreChannelConversation } from '@sheavly/host/conversations/pre-channel-migration.helper';
import type { MigrationStatus } from '@sheavly/protocol/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { openConversationStore } from '@sheavly/storage/conversation-format/open-conversation-store.helper';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { channelShapeOf, entryKindCounts } from '@sheavly/testing/store/channel-shape.fake';
import { tellFormatWatch } from '../../profiles/format-watch.helper.js';
import { useCopyFolders } from '../../testing/restore-copies.fake.js';
import { compareStoredRestores } from '../compare-stored-restores.helper.js';

const { tempFolder, keptOnDisk } = useCopyFolders();

/** A conversation the real runtime ran, with its stream and its history but no channels, copied `count` times. */
async function streamOnlyCopies(count: number): Promise<{ id: ConversationId; copies: string[] }> {
  const { workspace, id } = await keptOnDisk();

  await rm(path.join(workspace, 'conversations', id, 'channels'), { recursive: true });

  const copies: string[] = [];

  for (let each = 0; each < count; each += 1) {
    const copy = await tempFolder();

    await cp(workspace, copy, { recursive: true });
    copies.push(copy);
  }

  return { id, copies };
}

/** Every file under `folder` with its bytes, by relative name. */
async function bytesOf(folder: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });

  for (const entry of entries.filter((each) => each.isFile())) {
    const file = path.join(entry.parentPath, entry.name);

    files[path.relative(folder, file)] = await readFile(file, 'utf8');
  }

  return files;
}

/** A store as the backend opens it: decorated, the format chain on, telling a watch of what it does. */
function chainStore(params: { workspace: string; watch?: FormatWatch }) {
  const { workspace, watch } = params;

  return openConversationStore({
    folder: workspace,
    onProblem: () => undefined,
    onFormat: (event) => {
      if (watch) tellFormatWatch({ watch, event });
    },
  });
}

describe('the chain and the old path on a conversation the real runtime ran, stored as a stream', () => {
  it('give the same channels and the same tree: the old path through the host, the chain at the first access', async () => {
    const {
      id,
      copies: [oldPath = '', chain = ''],
    } = await streamOnlyCopies(2);
    const raw = new FileConversationStore({ folder: oldPath, onProblem: () => undefined });

    expect(await migratePreChannelConversation({ store: raw, id })).toEqual({
      outcome: 'migrated',
    });
    expect(await chainStore({ workspace: chain }).channels(id)).toContain('tree');

    const fromOld = await channelShapeOf({ store: raw, id });
    const fromChain = await channelShapeOf({ store: chainStore({ workspace: chain }), id });

    expect(fromChain).toEqual(fromOld);
    expect(fromChain.length).toBeGreaterThan(2);
    expect(entryKindCounts(fromChain)).toEqual(entryKindCounts(fromOld));
  });

  it('restore equal both ways on each, and the chain leaves format.json at version 1 where the old path leaves none', async () => {
    const {
      id,
      copies: [oldPath = '', chain = ''],
    } = await streamOnlyCopies(2);

    await migratePreChannelConversation({
      store: new FileConversationStore({ folder: oldPath, onProblem: () => undefined }),
      id,
    });
    await chainStore({ workspace: chain }).channels(id);

    expect(await compareStoredRestores({ workspace: oldPath, id, env: {} })).toMatchObject({
      result: 'equal',
    });
    expect(await compareStoredRestores({ workspace: chain, id, env: {} })).toMatchObject({
      result: 'equal',
    });
    expect(await bytesOf(path.join(oldPath, 'conversations', id))).not.toHaveProperty(
      'format.json',
    );
    expect(
      JSON.parse((await bytesOf(path.join(chain, 'conversations', id)))['format.json'] ?? ''),
    ).toEqual({
      version: 1,
    });
  });

  it('change nothing in a second run, and the host then finds the conversation has its channels', async () => {
    const {
      id,
      copies: [chain = ''],
    } = await streamOnlyCopies(1);

    await chainStore({ workspace: chain }).channels(id);

    const settled = await bytesOf(chain);
    const reopened = chainStore({ workspace: chain });

    expect(await reopened.channels(id)).toContain('tree');
    expect(await migratePreChannelConversation({ store: reopened, id })).toEqual({
      outcome: 'has_channels',
    });
    expect(await bytesOf(chain)).toEqual(settled);
  });
});

describe('the command that migrates a stored conversation, over the chain', () => {
  /** The host over a store that runs the chain, told of its upgrades as the backend tells it. */
  function hostOver(workspace: string) {
    const watch = new FormatWatch();
    const seen: Promise<MigrationStatus>[] = [];
    const store = openConversationStore({
      folder: workspace,
      onProblem: () => undefined,
      onFormat: (event) => {
        tellFormatWatch({ watch, event });

        if (event.kind === 'progress') seen.push(conversations.migrationProgress(event.id));
      },
    });
    const conversations = new Conversations({
      store,
      formatWatch: watch,
      create: () => Promise.reject(new Error('no conversation is started here')),
    });

    return { conversations, seen };
  }

  it('answers migrated for the conversation it converted, then has_channels, and shows the progress', async () => {
    const {
      id,
      copies: [workspace = ''],
    } = await streamOnlyCopies(1);
    const { conversations, seen } = hostOver(workspace);

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'migrated' });
    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
    expect(await conversations.migrationProgress(id)).toEqual({ state: 'idle' });

    const statuses = await Promise.all(seen);

    expect(statuses[0]).toMatchObject({ state: 'running', phase: 'planning', done: 0 });
    expect(statuses.at(-1)).toMatchObject({ state: 'running', phase: 'writing' });
    expect(statuses.at(-1)).toHaveProperty('total');
  });

  it('answers has_channels for a conversation an earlier access converted: a reopen is told only in the log', async () => {
    const {
      id,
      copies: [workspace = ''],
    } = await streamOnlyCopies(1);
    const { conversations } = hostOver(workspace);

    await chainStore({ workspace }).channels(id);

    expect(await conversations.migrateStored(id)).toEqual({ outcome: 'has_channels' });
  });
});
