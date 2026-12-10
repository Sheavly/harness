import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { first } from '@sheavly/testing/store/channel-entries.fake';
import { StorageFileError } from '../../errors/storage.errors.js';
import type * as JsonFile from '../../json-file/json-file.helper.js';
import type * as NewFile from '../../jsonl-file/new-file.helper.js';
import { FileConversationStore } from '../../conversation-store/conversation-store.service.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';
import { MAX_JSON_DOCUMENT_BYTES } from '../format-version.constants.js';

/** What the storage helpers were called with, in order, and whether the next file sync fails. */
const record = vi.hoisted(() => {
  const calls: string[] = [];

  return { calls, failFileSync: false };
});

// The same helpers, which record the order of the steps of a replacement; a failing sync of the
// new file is played by the helper that makes and syncs it failing after the file is there.
vi.mock('../../jsonl-file/new-file.helper.js', async (importOriginal) => {
  const actual = await importOriginal<typeof NewFile>();

  return {
    ...actual,
    createFileOnce: async (params: Parameters<typeof actual.createFileOnce>[0]) => {
      record.calls.push('sync the new file');
      await actual.createFileOnce(params);

      if (record.failFileSync) throw new StorageFileError({ file: params.file, cause: 'EIO' });
    },
    syncFolder: async (folder: string) => {
      record.calls.push('sync the folder');
      await actual.syncFolder(folder);
    },
  };
});

vi.mock('../../json-file/json-file.helper.js', async (importOriginal) => {
  const actual = await importOriginal<typeof JsonFile>();

  return {
    ...actual,
    replaceFile: async (params: Parameters<typeof actual.replaceFile>[0]) => {
      record.calls.push('rename');
      await actual.replaceFile(params);
    },
  };
});

const temp = useTempFolder('conversation-files-durable-');
const OLD = '{\n  "mode": "high"\n}\n';

async function filesOver(index: string) {
  const folder = path.join(temp.path(), 'conversations', first);
  const store = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });

  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'index.json'), index);

  return { folder, files: conversationFilesOf({ id: first, folder, store }) };
}

beforeEach(() => {
  record.calls.length = 0;
  record.failFileSync = false;
});

describe('replacing a JSON document', () => {
  it('syncs the new file, renames it over the old one, and then syncs the folder', async () => {
    const { folder, files } = await filesOver(OLD);

    await files.replaceJsonDocument({ name: 'index.json', value: { effort: 'high' } });

    expect(record.calls).toEqual(['sync the new file', 'rename', 'sync the folder']);
    expect(await readFile(path.join(folder, 'index.json'), 'utf8')).toBe(
      '{\n  "effort": "high"\n}\n',
    );
    expect(await readdir(folder)).toEqual(['index.json']);
  });

  it('keeps the old document and leaves no temporary file when the new file cannot be synced', async () => {
    const { folder, files } = await filesOver(OLD);

    record.failFileSync = true;

    await expect(
      files.replaceJsonDocument({ name: 'index.json', value: { effort: 'high' } }),
    ).rejects.toBeInstanceOf(StoreError);

    expect(record.calls).toEqual(['sync the new file']);
    expect(await readFile(path.join(folder, 'index.json'), 'utf8')).toBe(OLD);
    expect(await readdir(folder)).toEqual(['index.json']);
  });
});

describe('reading a JSON document', () => {
  it('reads one at the limit and calls one past it unreadable, without reading it', async () => {
    const small = await filesOver(`"${'a'.repeat(MAX_JSON_DOCUMENT_BYTES - 2)}"`);

    expect(await small.files.readJsonDocument('index.json')).toMatchObject({ state: 'found' });

    const big = await filesOver(`"${'a'.repeat(MAX_JSON_DOCUMENT_BYTES - 1)}"`);

    expect(await big.files.readJsonDocument('index.json')).toEqual({ state: 'unreadable' });
  });

  it('says missing for a file that is not there', async () => {
    const { files } = await filesOver(OLD);

    expect(await files.readJsonDocument('other.json')).toEqual({ state: 'missing' });
  });
});
