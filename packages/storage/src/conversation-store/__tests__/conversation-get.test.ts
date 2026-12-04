import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONVERSATION, indexOf } from '@sheavly/testing/store/store-contract.fake';
import { OTHER, openStore } from '../../testing/open-store.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';

const temp = useTempFolder('file-conversation-get-');

const open = () => openStore(temp.path());

async function plantIndex(params: { folder: string; text: string }) {
  await mkdir(params.folder, { recursive: true });
  await writeFile(path.join(params.folder, 'index.json'), params.text);
}

describe('FileConversationStore.get', () => {
  it('reads an index written with the earlier `mode` as the `effort` it is now', async () => {
    const { store, conversations } = open();
    const { effort: _effort, ...rest } = indexOf(CONVERSATION, 10);

    await plantIndex({
      folder: path.join(conversations, CONVERSATION),
      text: JSON.stringify({ ...rest, mode: 'high' }),
    });

    expect(await store.get(CONVERSATION)).toEqual({ ...rest, effort: 'high' });
  });

  it('reads that one index and not the others: another conversation’s damaged index is not told', async () => {
    const { store, problems, conversations } = open();

    await store.writeIndex(indexOf(CONVERSATION, 10));
    await plantIndex({ folder: path.join(conversations, OTHER), text: '{ not json' });

    expect(await store.get(CONVERSATION)).toEqual(indexOf(CONVERSATION, 10));
    expect(problems).toEqual([]);
  });

  it('tells a damaged index of the conversation asked for, as list does, and answers undefined', async () => {
    const { store, problems, conversations } = open();

    await plantIndex({ folder: path.join(conversations, CONVERSATION), text: '{ not json' });

    expect(await store.get(CONVERSATION)).toBeUndefined();
    expect(problems).toHaveLength(1);
  });

  it('answers undefined for a folder whose index holds another conversation', async () => {
    const { store, problems, conversations } = open();

    await plantIndex({
      folder: path.join(conversations, CONVERSATION),
      text: JSON.stringify(indexOf(OTHER, 10)),
    });

    expect(await store.get(CONVERSATION)).toBeUndefined();
    expect(problems).toHaveLength(1);
  });

  it('answers undefined for a conversation this store deleted, without reading its folder', async () => {
    const { store, conversations } = open();

    await store.writeIndex(indexOf(CONVERSATION, 10));
    await store.delete(CONVERSATION);
    // A late write that makes the folder again must not bring the conversation back.
    await plantIndex({
      folder: path.join(conversations, CONVERSATION),
      text: JSON.stringify(indexOf(CONVERSATION, 10)),
    });

    expect(await store.get(CONVERSATION)).toBeUndefined();
  });
});
