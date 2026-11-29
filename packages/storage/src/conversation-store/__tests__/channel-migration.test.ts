import { chmod, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { appendAll, entryOf, first, lineBytes } from '@sheavly/testing/store/channel-entries.fake';
import { oldLog } from '@sheavly/testing/store/channel-migration-contract.fake';
import { writeJsonFile } from '../../json-file/json-file.helper.js';
import {
  dieAt,
  filesOf,
  liveEntries,
  openConversation,
  recomputed,
  seedChannels,
  sideLog,
  snapshotOf,
} from '../../testing/channel-migration.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { channelIndexSchema } from '../channel-index.validator.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('channel-migration-');
const folder = () => path.join(temp.path(), 'conversation');
const updated = (cursor: string, channel = 'main') => entryOf({ type: 'updated', cursor, channel });

async function* firstEntries(params: {
  entries: AsyncIterable<ChannelEntry>;
  count: number;
}): AsyncGenerator<ChannelEntry> {
  let seen = 0;

  for await (const entry of params.entries) {
    if (seen === params.count) return;

    seen += 1;
    yield { ...entry, format: 'items' };
  }
}

describe('replacing the channels of a conversation on disk', () => {
  it('keeps each original, byte for byte, apart from the channels, and no temporary file', async () => {
    const channels = openConversation({ folder: folder() });

    await seedChannels(channels);

    const before = await snapshotOf(folder());

    await channels.migrations().replace({ channels: await recomputed(channels) });

    expect(await filesOf(folder())).toEqual([
      'channels.before-items/main.jsonl',
      'channels.before-items/t1.jsonl',
      'channels/main.jsonl',
      'channels/t1.jsonl',
    ]);

    const after = await snapshotOf(folder());

    expect(after['channels.before-items/main.jsonl']).toBe(before['channels/main.jsonl']);
    expect(after['channels.before-items/t1.jsonl']).toBe(before['channels/t1.jsonl']);
    expect((await channels.names()).toSorted()).toEqual(['main', 't1']);
  });

  it.skipIf(process.platform === 'win32')('keeps the modes of the log it replaces', async () => {
    const channels = openConversation({ folder: folder() });

    await seedChannels(channels);
    await chmod(path.join(folder(), 'channels', 'main.jsonl'), 0o640);
    await channels.migrations().replace({ channels: await recomputed(channels) });

    const after = await snapshotOf(folder());

    expect(after['channels/main.jsonl']).toMatch(/^file 640 /);
    expect(after['channels.before-items/main.jsonl']).toMatch(/^file 640 /);
    expect(after['channels/t1.jsonl']).toMatch(/^file 600 /);
    expect(after.channels).toBe('folder 700');
    expect(after['channels.before-items']).toBe('folder 700');
  });

  it('does not count, or list, a temporary file a cut-short replacement left', async () => {
    const channels = openConversation({ folder: folder() });

    await seedChannels(channels);

    const stored = [...oldLog(), ...sideLog()].reduce((sum, each) => sum + lineBytes(each), 0);
    const room = stored + lineBytes(updated('s3')) + 5;
    const marker = dieAt({ step: 'marker' });

    void channels.migrations({ step: marker.step }).replace({
      channels: await recomputed(channels),
    });
    await marker.reached;

    expect(await filesOf(folder())).toContain('channels/main.replace');

    // The new logs are written beside the old: counted, they would be past the limit.
    const restarted = openConversation({ folder: folder(), limits: { conversationBytes: room } });

    expect((await restarted.names()).toSorted()).toEqual(['main', 't1']);
    await restarted.logOf('main').append(updated('s3'));
    expect(await liveEntries({ channels: restarted, name: 'main' })).toHaveLength(4);
  });

  it('removes the stale index and full marker, so the next read rebuilds the index', async () => {
    const channels = openConversation({ folder: folder() });
    const log = channels.logOf('main');
    const exists = async (file: string) => Object.keys(await snapshotOf(folder())).includes(file);

    await log.append(entryOf({ type: 'opened', cursor: 's0' }));

    for (let cursor = 1; cursor < 1100; cursor += 1) {
      await log.append(updated(`s${String(cursor)}`));
    }

    await writeJsonFile({
      file: path.join(folder(), 'channels', 'main.full'),
      value: { reason: 'it is full' },
    });
    expect(await exists('channels/main.idx')).toBe(true);

    await channels.migrations().replace({
      channels: [{ channel: 'main', entries: firstEntries({ entries: log.read(), count: 1050 }) }],
    });

    expect(await exists('channels/main.idx')).toBe(false);
    expect(await exists('channels/main.full')).toBe(false);

    // A log of more than a block of lines: the read that loads it writes its index again.
    expect(await log.head()).toMatchObject({ count: 1050, newest: { cursor: 's1049' } });
    expect((await log.read({ tail: 2 }).next()).value).toMatchObject({ cursor: 's1048' });

    const index = channelIndexSchema.parse(
      JSON.parse(await readFile(path.join(folder(), 'channels', 'main.idx'), 'utf8')),
    );

    expect(index.count).toBe(1050);
    await log.append(updated('s1050'));
  });

  it.each([
    {
      name: 'a gap',
      limits: {},
      async *entries() {
        yield entryOf({ type: 'opened', cursor: 's0' });
        yield updated('s2');
      },
    },
    {
      name: 'a source that fails midway',
      limits: {},
      async *entries() {
        yield entryOf({ type: 'opened', cursor: 's0' });
        await Promise.resolve();
        throw new Error('the source failed');
      },
    },
    {
      name: 'a log past the size of a channel',
      limits: { channelBytes: oldLog().reduce((sum, each) => sum + lineBytes(each), 0) + 10 },
      async *entries() {
        yield entryOf({ type: 'opened', cursor: 's0' });
        yield { ...updated('s1'), pad: 'x'.repeat(200) };
      },
    },
  ])('leaves the conversation byte for byte as it was after $name', async (refused) => {
    const channels = openConversation({ folder: folder(), limits: refused.limits });

    await seedChannels(channels);

    const before = await snapshotOf(folder());

    await expect(
      channels
        .migrations()
        .replace({ channels: [{ channel: 'main', entries: refused.entries() }] }),
    ).rejects.toMatchObject({ name: 'StoreError' });

    expect(await snapshotOf(folder())).toEqual(before);
    expect(await channels.migrations().unfinished()).toBe(false);
  });

  it('removes the originals with the conversation', async () => {
    const store = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });
    const conversation = path.join(temp.path(), 'conversations', first);

    await appendAll({ store, entries: oldLog() });
    await store.migrateChannels(first).replace({
      channels: [
        {
          channel: 'main',
          entries: firstEntries({
            entries: store.channel({ id: first, channel: 'main' }).read(),
            count: 2,
          }),
        },
      ],
    });
    expect(await readdir(conversation)).toContain('channels.before-items');

    await store.delete(first);
    await expect(readdir(conversation)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
