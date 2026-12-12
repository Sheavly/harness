import { appendFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { entryOf } from '@sheavly/testing/store/channel-entries.fake';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { censusId, hashOfTree, useCensusWorld } from '../../testing/census-world.fake.js';
import { CensusWriteRefusedError } from '../format-census.errors.js';
import { readChannelFromStart } from '../read-only-channel.helper.js';
import { readOnlyFilesOf } from '../read-only-files.helper.js';
import { ReadOnlyConversationStore } from '../read-only-store.service.js';

const { workspace, place } = useCensusWorld();

async function aConversation() {
  const root = await workspace();
  const id = censusId(1);
  const folder = await place({ workspace: root, id, form: 'current' });
  const store = new ReadOnlyConversationStore(root);

  return { root, id, folder, store, files: readOnlyFilesOf({ id, folder, store }) };
}

/** Nothing, as an async stream. */
async function* noEntries(): AsyncGenerator<never> {
  yield* [];
}

/** What a call that must be refused ends in: the census's own refusal, whether it throws or rejects. */
async function refusalOf(call: () => unknown): Promise<unknown> {
  try {
    await call();
  } catch (caughtError) {
    return caughtError;
  }

  return undefined;
}

describe('the files a step’s check is given', () => {
  it('refuse every method that writes, and read the same files the chain’s steps read', async () => {
    const { files } = await aConversation();
    const writes = [
      () => files.replaceJsonLines({ name: 'history.jsonl', values: noEntries() }),
      () =>
        files.rewriteTextLines({
          name: 'history.jsonl',
          backup: 'history.before',
          change: () => undefined,
        }),
      () => files.replaceJsonDocument({ name: 'index.json', value: {} }),
      () => files.createChannels([]),
      () => files.addChannel({ channel: 'a1', entries: noEntries() }),
      () => files.migrateChannels().replace({ channels: [] }),
      () => files.migrateChannels().noteUnreadable({ revision: 1, channels: [] }),
    ];

    for (const write of writes) {
      expect(await refusalOf(write)).toBeInstanceOf(CensusWriteRefusedError);
    }

    expect(await files.exists('index.json')).toBe(true);
    expect(await files.channels()).toContain('tree');
    expect(await files.conversation()).toMatchObject({ id: censusId(1) });
  });
});

describe('the store view a census reads through', () => {
  it('refuses everything but its reads: a write of the index, a rename, a delete, a handle, a new channel, an upgrade', async () => {
    const { id, store } = await aConversation();
    const calls = [
      () => store.writeIndex(indexOf(id, 1)),
      () => store.rename({ id, title: 't' }),
      () => store.delete(id),
      () => store.history(),
      () => store.shell(),
      () => store.queue(),
      () => store.outputs(),
      () => store.attachments(),
      () => store.createChannels(),
      () => store.addChannel(),
      () => store.makeCurrent(),
      () =>
        store
          .channel({ id, channel: 'tree' })
          .append(entryOf({ channel: 'tree', type: 'opened', cursor: 's0' })),
      () => store.channel({ id, channel: 'tree' }).read({ tail: 1 })[Symbol.asyncIterator]().next(),
    ];

    for (const call of calls) expect(await refusalOf(call)).toBeInstanceOf(CensusWriteRefusedError);
  });

  it('reads a channel longer than an index block to its end and writes no index cache beside it', async () => {
    const { root, id, folder } = await aConversation();
    const log = path.join(folder, 'channels', 'tree.jsonl');
    const entry = (cursor: number) =>
      `${JSON.stringify({ channel: 'tree', type: 'updated', cursor: `s${String(cursor)}`, at: cursor, node: { id: 'tree', title: 'Chat' } })}\n`;

    for (let at = 2; at < 2500; at += 1) await appendFile(log, entry(at));

    const before = await hashOfTree(root);
    let count = 0;

    for await (const read of readChannelFromStart({
      conversations: path.join(root, 'conversations'),
      id,
      channel: 'tree',
    })) {
      count += read.type === 'updated' ? 1 : 0;
    }

    expect(count).toBeGreaterThan(2400);
    expect(await hashOfTree(root)).toBe(before);
  });
});
