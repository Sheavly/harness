import path from 'node:path';
import { now } from '@sheavly/core/clock/clock.helper';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { FORMAT_STEPS } from '@sheavly/storage/conversation-format/format-steps.helper';
import { readFolderEntries } from '@sheavly/storage/listing/listing.helper';
import {
  CONVERSATIONS_FOLDER_NAME,
  PROFILES_FOLDER_NAME,
  WORKSPACES_FOLDER_NAME,
} from './format-census.constants.js';
import type { CensusCounts, CensusEntry } from './format-census.types.js';
import { censusEntryOf, unreadableCodeOf } from './format-census.utils.js';
import { tallyCensus } from './format-census-tally.utils.js';
import { judgeChain } from './judge-chain.helper.js';
import { readConversationFacts } from './read-conversation-facts.helper.js';
import { readOnlyFilesOf } from './read-only-files.helper.js';
import { ReadOnlyConversationStore } from './read-only-store.service.js';

/** The folders of `folder` that are folders, by name and in a fixed order; a link is not followed. */
async function subfolders(folder: string): Promise<string[]> {
  return (await readFolderEntries(folder))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
}

/**
 * The `conversations` folders under `root`: a home (`profiles/<profile>/workspaces/<workspace>/
 * conversations`), a workspace folder (`conversations`), or `root` itself when it is named
 * `conversations`. A link to any of those folders is not followed, so a folder that holds only links
 * has none, and the census says so instead of counting nothing.
 */
async function conversationsFoldersOf(root: string): Promise<string[]> {
  const top = await subfolders(root);

  if (top.includes(PROFILES_FOLDER_NAME)) return homeConversationsFolders(root);

  if (top.includes(CONVERSATIONS_FOLDER_NAME)) return [path.join(root, CONVERSATIONS_FOLDER_NAME)];

  return path.basename(path.resolve(root)) === CONVERSATIONS_FOLDER_NAME ? [root] : [];
}

/** The `conversations` folders of every workspace of every profile of home `root`, in a fixed order. */
async function homeConversationsFolders(root: string): Promise<string[]> {
  const profiles = path.join(root, PROFILES_FOLDER_NAME);
  const workspaces: string[] = [];

  for (const profile of await subfolders(profiles)) {
    const folder = path.join(profiles, profile, WORKSPACES_FOLDER_NAME);

    workspaces.push(...(await subfolders(folder)).map((name) => path.join(folder, name)));
  }

  const folders: string[] = [];

  for (const workspace of workspaces) {
    if ((await subfolders(workspace)).includes(CONVERSATIONS_FOLDER_NAME)) {
      folders.push(path.join(workspace, CONVERSATIONS_FOLDER_NAME));
    }
  }

  return folders;
}

/**
 * What the real steps say of conversation `id` in `folder`: its version, then the checks of the
 * steps from it up (`judgeChain`) over the read-only view of its files. Only a conversation below
 * the version the code reads is asked; one whose version file cannot be used is not.
 */
async function entryFor(params: {
  folder: string;
  id: ConversationId;
  store: ReadOnlyConversationStore;
}): Promise<CensusEntry> {
  const { folder, id, store } = params;
  const facts = await readConversationFacts({ folder, id });
  const latest = FORMAT_STEPS.length;
  const { version } = facts;
  const verdict =
    version.kind !== 'unreadable' && version.version < latest
      ? await judgeChain({
          steps: FORMAT_STEPS,
          from: version.version,
          files: readOnlyFilesOf({ id, folder, store }),
        })
      : undefined;

  return censusEntryOf({ facts, verdict, latest, nowMs: now() });
}

/**
 * The entry of one conversation, or, when it cannot be read as it is (a link, a special file, a
 * permission denied, a folder that holds a file where it should hold a folder), an `unreadable`
 * one with a closed code. A failure that is not one of those is not ours to hide: it ends the scan.
 */
async function entryOrUnreadable(params: {
  folder: string;
  id: ConversationId;
  store: ReadOnlyConversationStore;
}): Promise<CensusEntry> {
  try {
    return await entryFor(params);
  } catch (caughtError) {
    const code = unreadableCodeOf(caughtError);

    if (code === undefined) throw caughtError;

    return { kind: 'unreadable', id: params.id, code };
  }
}

/** The entries of the conversations in `conversations`, and how many of its entries are not conversation folders. */
async function scanConversationsFolder(
  conversations: string,
): Promise<{ entries: CensusEntry[]; notFolders: number }> {
  const found = await readFolderEntries(conversations);
  const store = new ReadOnlyConversationStore(path.dirname(conversations));
  const ids = found.flatMap((entry) => {
    const id = conversationIdSchema.safeParse(entry.name);

    return entry.isDirectory() && id.success ? [id.data] : [];
  });
  const entries: CensusEntry[] = [];

  for (const id of ids) {
    entries.push(await entryOrUnreadable({ folder: path.join(conversations, id), id, store }));
  }

  return { entries, notFolders: found.length - ids.length };
}

/**
 * The census of every conversation folder under `root` (see `conversationsFoldersOf`), one after
 * the other. Reads only: the checks are the real steps' over a view that throws on a write, so
 * nothing is written and no step runs.
 */
export async function scanFormatCensus(root: string): Promise<CensusCounts> {
  const entries: CensusEntry[] = [];
  const steps = FORMAT_STEPS.map(({ name }) => name);
  const folders = await conversationsFoldersOf(root);
  let notFolders = 0;

  for (const conversations of folders) {
    const scanned = await scanConversationsFolder(conversations);

    entries.push(...scanned.entries);
    notFolders += scanned.notFolders;
  }

  return tallyCensus({ entries, steps, notFolders, conversationsFolders: folders.length });
}
