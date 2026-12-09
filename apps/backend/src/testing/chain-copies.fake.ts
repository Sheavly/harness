import { cp, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from 'vitest';
import { Conversations } from '@sheavly/host/conversations/conversations.service';
import { FormatWatch } from '@sheavly/host/conversations/format-watch.service';
import { migratePreChannelConversation } from '@sheavly/host/conversations/pre-channel-migration.helper';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { MigrationStatus } from '@sheavly/protocol/store/store.types';
import { openConversationStore } from '@sheavly/storage/conversation-format/open-conversation-store.helper';
import { isChannelIndexCache } from '@sheavly/storage/conversation-store/channel-cache.utils';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { tellFormatWatch } from '../profiles/format-watch.helper.js';

/** Test-only: `workspace` copied `count` times, each into a folder of its own made by `tempFolder`. */
export async function copiesOf(params: {
  workspace: string;
  count: number;
  tempFolder: () => Promise<string>;
}): Promise<string[]> {
  const copies: string[] = [];

  for (let each = 0; each < params.count; each += 1) {
    const copy = await params.tempFolder();

    await cp(params.workspace, copy, { recursive: true });
    copies.push(copy);
  }

  return copies;
}

/** Test-only: every file under `folder` with its bytes, by relative name. */
export async function bytesOf(folder: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });

  for (const entry of entries.filter((each) => each.isFile())) {
    const file = path.join(entry.parentPath, entry.name);

    files[path.relative(folder, file)] = await readFile(file, 'utf8');
  }

  return files;
}

/**
 * Test-only: `bytesOf` without the channel readers' `.idx` caches. A channel over one index block
 * gets its cache on the first read of either path, so a claim that an access writes nothing
 * compares these, never the whole folder.
 */
export async function settledBytesOf(folder: string): Promise<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(await bytesOf(folder)).filter(([name]) => !isChannelIndexCache(name)),
  );
}

/** Test-only: a store as the backend opens it: decorated, the format chain on, telling a watch of what it does. */
export function chainStore(params: { workspace: string; watch?: FormatWatch }) {
  const { workspace, watch } = params;

  return openConversationStore({
    folder: workspace,
    onProblem: () => undefined,
    onFormat: (event) => {
      if (watch) tellFormatWatch({ watch, event });
    },
  });
}

/** Test-only: the host over a store that runs the chain, told of its upgrades as the backend tells it. */
export function hostOverChain(workspace: string) {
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

/**
 * Test-only: the two ways a conversation is migrated, on two copies of it: the old path through
 * the host on the raw store of `oldPath`, which answers migrated, and the chain at the first access
 * of `chain`, which then has a tree. Gives both stores for the test to compare.
 */
export async function migrateBothWays(params: {
  id: ConversationId;
  oldPath: string;
  chain: string;
}) {
  const { id, oldPath, chain } = params;
  const raw = new FileConversationStore({ folder: oldPath, onProblem: () => undefined });

  expect(await migratePreChannelConversation({ store: raw, id })).toEqual({
    outcome: 'migrated',
  });

  const opened = chainStore({ workspace: chain });

  expect(await opened.channels(id)).toContain('tree');

  return { raw, opened };
}

/**
 * Test-only: a second access of conversation `id` in `workspace`, after the chain made it current,
 * changes nothing (but the `.idx` caches a channel reader writes on its first scan of a long
 * channel, which are left out), and the host's old path then finds it has its channels.
 */
export async function expectSecondRunChangesNothing(params: {
  id: ConversationId;
  workspace: string;
  /** A read the test makes of the conversation between the accesses, as a restore of it would. */
  between?: () => Promise<unknown>;
}): Promise<void> {
  const { id, workspace } = params;

  await chainStore({ workspace }).channels(id);

  const settled = await settledBytesOf(workspace);
  const reopened = chainStore({ workspace });

  expect(await reopened.channels(id)).toContain('tree');
  expect(await migratePreChannelConversation({ store: reopened, id })).toEqual({
    outcome: 'has_channels',
  });
  await params.between?.();
  expect(await settledBytesOf(workspace)).toEqual(settled);
}

/**
 * Test-only: the command's migration of a stored conversation over the chain, on `workspace`: it
 * answers migrated, then has_channels, and shows no progress once it is done. Gives the progress it
 * showed while it ran.
 */
export async function migrateStoredThenAgain(params: {
  workspace: string;
  id: ConversationId;
}): Promise<MigrationStatus[]> {
  const { conversations, seen } = hostOverChain(params.workspace);

  expect(await conversations.migrateStored(params.id)).toEqual({ outcome: 'migrated' });
  expect(await conversations.migrateStored(params.id)).toEqual({ outcome: 'has_channels' });
  expect(await conversations.migrationProgress(params.id)).toEqual({ state: 'idle' });

  return Promise.all(seen);
}
