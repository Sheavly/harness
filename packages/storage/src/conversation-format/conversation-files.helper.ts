import { lstat, stat } from 'node:fs/promises';
import { z } from 'zod';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles, JsonDocument } from '@sheavly/core/store/format.types';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { errorCode, isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { isRegularFile } from '../conversation-store/channel-migration.helper.js';
import { asStoreError } from '../conversation-store/conversation-store.utils.js';
import { PRIVATE_FILE_MODE } from '../json-file/json-file.constants.js';
import { jsonDocumentText, readJsonFile } from '../json-file/json-file.helper.js';
import { StorageFileError } from '../errors/storage.errors.js';
import { readFolderEntries } from '../listing/listing.helper.js';
import { readJsonLines, readTextLinesAt } from '../jsonl-file/jsonl-file.helper.js';
import { createFileOnce, writeNewJsonLog } from '../jsonl-file/new-file.helper.js';
import { namedPath } from '../safe-path/safe-path.helper.js';
import { conversationFileNameSchema } from './file-name.validator.js';
import {
  MAX_FILE_NAME_PARTS,
  MAX_JSON_DOCUMENT_BYTES,
  MAX_REPLACED_FILE_BYTES,
} from './format-version.constants.js';
import { replaceDurably } from './replace-durably.helper.js';
import { rewriteLines } from './rewrite-lines.helper.js';

/**
 * The files of ONE conversation as a migration step may reach them (`ConversationFiles`): the
 * conversation's folder `folder` and nothing outside it, by names checked one part at a time, and
 * the channel operations of `store` (the raw store, so an upgrade never calls itself) for
 * conversation `id` only. Reading and replacing a file are the storage layer's own helpers, so a
 * step writes no file by hand.
 */
export function conversationFilesOf(params: {
  id: ConversationId;
  folder: string;
  store: ConversationStore;
}): ConversationFiles {
  const { id, folder, store } = params;
  const fileOf = (name: string) => fileInFolder({ folder, name });

  return {
    id,
    exists: async (name) => isRegularFile(fileOf(name)),
    isLink: async (name) => isLinkAt(fileOf(name)),
    readJsonLines: (name) => readLines(() => fileOf(name)),
    replaceJsonLines: async ({ name, values }) => replaceLines({ file: fileOf(name), values }),
    listFiles: async (folderName) => listFilesIn(fileOf(folderName)),
    readTextLines: (name) => textLines(() => fileOf(name)),
    rewriteTextLines: async ({ name, backup, change }) =>
      rewriteLines({ file: fileOf(name), backup: fileOf(backup), change }),
    readJsonDocument: async (name) => readDocument(fileOf(name)),
    replaceJsonDocument: async ({ name, value }) => replaceDocument({ file: fileOf(name), value }),
    channels: async () => store.channels(id),
    readChannel: (channel) => store.channel({ id, channel }).read('start'),
    legacyStream: () => store.legacyStream(id),
    createChannels: async (channels) => store.createChannels({ id, channels }),
    addChannel: async (channel) => store.addChannel({ id, channel }),
    migrateChannels: () => store.migrateChannels(id),
    conversation: async () => store.get(id),
    streamForMigration: (reading) =>
      store.streamForMigration({ id, onSkipped: reading?.onSkipped }),
    userMessagesForMigration: () => store.userMessagesForMigration(id),
  };
}

/**
 * The path of file `name` (parts joined by `/`) inside `folder`: at most `MAX_FILE_NAME_PARTS`
 * parts, each checked by `conversationFileNameSchema` and joined by `namedPath`. Anything else
 * throws a `StoreError` before a path exists.
 */
function fileInFolder(params: { folder: string; name: string }): string {
  const { folder, name } = params;
  const parts = name.split('/');

  if (parts.length > MAX_FILE_NAME_PARTS) {
    throw new StoreError({
      reason: 'failed',
      message: `A migration step named a file of more than ${String(MAX_FILE_NAME_PARTS)} parts`,
    });
  }

  try {
    return parts.reduce(
      (parent, part) =>
        namedPath({ folder: parent, name: part, shape: conversationFileNameSchema }),
      folder,
    );
  } catch (caughtError) {
    throw asStoreError(caughtError);
  }
}

/** Whether `file` is a symbolic link (not followed); a file that is not there is not one. */
async function isLinkAt(file: string): Promise<boolean> {
  try {
    return (await lstat(file)).isSymbolicLink();
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return false;

    throw asStoreError(new StorageFileError({ file, cause: caughtError }));
  }
}

const anyValue = z.unknown();

/** The lines of the file `fileOf` names as parsed JSON; the name is checked when the read starts. */
async function* readLines(fileOf: () => string): AsyncGenerator {
  try {
    yield* readJsonLines({ file: fileOf(), schema: anyValue });
  } catch (caughtError) {
    throw asStoreError(caughtError);
  }
}

/** The lines of the file `fileOf` names as text; the name is checked when the read starts. */
async function* textLines(
  fileOf: () => string,
): AsyncGenerator<{ text: string; terminated: boolean }> {
  try {
    for await (const { text, terminated } of readTextLinesAt({ file: fileOf() })) {
      yield { text, terminated };
    }
  } catch (caughtError) {
    throw asStoreError(caughtError);
  }
}

/**
 * The names of the regular files in `folder`, sorted: none when it is not there, and none when it
 * is a file and no folder, which holds no file of its own to list.
 */
async function listFilesIn(folder: string): Promise<string[]> {
  try {
    return (await readFolderEntries(folder))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .toSorted();
  } catch (caughtError) {
    if (caughtError instanceof StorageFileError && errorCode(caughtError.cause) === 'ENOTDIR') {
      return [];
    }

    throw asStoreError(caughtError);
  }
}

/**
 * The JSON document in `file`: not there, one that cannot be used (a read that failed, not JSON,
 * bigger than `MAX_JSON_DOCUMENT_BYTES`, which is not read), or its value. The file's own error is
 * not passed on, since it may quote what the file holds.
 */
async function readDocument(file: string): Promise<JsonDocument> {
  try {
    if ((await sizeOf(file)) > MAX_JSON_DOCUMENT_BYTES) return { state: 'unreadable' };

    const value = await readJsonFile({ file, schema: anyValue, holdsSecrets: true });

    return value === undefined ? { state: 'missing' } : { state: 'found', value };
  } catch (caughtError) {
    if (caughtError instanceof StorageFileError) return { state: 'unreadable' };
    throw asStoreError(caughtError);
  }
}

/** The size of `file` in bytes, 0 when it is not there; a `StorageFileError` for any other failure. */
async function sizeOf(file: string): Promise<number> {
  return stat(file).then(
    ({ size }) => size,
    async (caughtError: unknown) =>
      isMissingPath(caughtError)
        ? 0
        : Promise.reject(new StorageFileError({ file, cause: caughtError })),
  );
}

/**
 * `value` written as the one document of `file`, in the form the store writes its index (two-space
 * indent, a final newline), made durable before and after the rename (see `replaceDurably`): the
 * step replaces thousands of indexes in a short while, and a crash must not leave an empty one.
 */
async function replaceDocument(params: { file: string; value: unknown }): Promise<void> {
  const { file } = params;
  let text: string;

  try {
    text = jsonDocumentText(params);
  } catch (caughtError) {
    throw asStoreError(caughtError);
  }

  await replaceDurably({ file, write: async (temp) => createFileOnce({ file: temp, text }) });
}

/**
 * Writes `values` to `<file>.replace` (an earlier, cut-short attempt's is removed first), makes it
 * durable and renames it over `file`: a crash leaves the old file, or the new one, and an attempt
 * that fails removes its own temporary file.
 */
async function replaceLines(params: {
  file: string;
  values: AsyncIterable<unknown>;
}): Promise<void> {
  const { file, values } = params;

  await replaceDurably({
    file,
    write: async (temp) => {
      await writeNewJsonLog({
        file: temp,
        mode: PRIVATE_FILE_MODE,
        values,
        maxBytes: MAX_REPLACED_FILE_BYTES,
      });
    },
  });
}
