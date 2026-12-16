import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONVERSATION, indexOf } from '@sheavly/testing/store/store-contract.fake';
import { OTHER, firstRecord, openStore } from '../../testing/open-store.fake.js';
import { seedLegacyStream, streamEntry } from '../../testing/legacy-stream.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';

const temp = useTempFolder('file-conversation-rename-');
const open = () => openStore(temp.path());

/** Every file under `root` with what it holds, by relative path. */
async function contentsUnder(root: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};

  for (const name of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!name.isFile()) continue;

    const file = path.join(name.parentPath, name.name);

    found[path.relative(root, file)] = await readFile(file, 'utf8');
  }

  return found;
}

describe('FileConversationStore.rename of a stored conversation', () => {
  it('changes the title and its source in the index and no other file or field', async () => {
    const { store, conversations } = open();

    await store.writeIndex({ ...indexOf(CONVERSATION, 10), updatedAt: 99, titleSource: 'prompt' });
    await store.writeIndex(indexOf(OTHER, 20));
    await seedLegacyStream({ conversations, id: CONVERSATION, lines: [streamEntry(0)] });
    await store.history({ id: CONVERSATION }).append([firstRecord()]);

    const before = await contentsUnder(conversations);

    await store.rename({ id: CONVERSATION, title: 'Mine' });

    const after = await contentsUnder(conversations);
    const indexFile = path.join(CONVERSATION, 'index.json');

    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());

    for (const [file, text] of Object.entries(before)) {
      if (file !== indexFile) expect(after[file]).toBe(text);
    }

    expect(await store.list()).toEqual([
      { ...indexOf(CONVERSATION, 10, 'Mine'), updatedAt: 99, titleSource: 'user' },
      indexOf(OTHER, 20),
    ]);
  });

  it('leaves no temporary file behind', async () => {
    const { store, conversations } = open();

    await store.writeIndex(indexOf(CONVERSATION, 10));
    await store.rename({ id: CONVERSATION, title: 'Mine' });

    expect(await readdir(path.join(conversations, CONVERSATION))).toEqual(['index.json']);
  });

  it('throws not_found for a conversation with no index, and creates nothing', async () => {
    const { store, conversations } = open();

    await expect(store.rename({ id: CONVERSATION, title: 'Mine' })).rejects.toMatchObject({
      name: 'StoreError',
      reason: 'not_found',
    });
    expect(await store.list()).toEqual([]);
    await expect(readdir(conversations)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('throws not_found for a conversation this store has deleted', async () => {
    const { store } = open();

    await store.writeIndex(indexOf(CONVERSATION, 10));
    await store.delete(CONVERSATION);

    await expect(store.rename({ id: CONVERSATION, title: 'Mine' })).rejects.toMatchObject({
      reason: 'not_found',
    });
    expect(await store.list()).toEqual([]);
  });
});
