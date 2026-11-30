import { lstat, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { first } from '@sheavly/testing/store/channel-entries.fake';
import { filesOf, openConversation, seedChannels } from '../../testing/channel-migration.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';
import { keepUnreadableRecord, statChannelFiles } from '../channel-unreadable.helper.js';
import { MAX_MARKER_BYTES, STAT_CONCURRENCY } from '../conversation-store.constants.js';

const temp = useTempFolder('channel-unreadable-');
const folder = () => path.join(temp.path(), 'conversation');
const recordFile = () => path.join(folder(), 'channels.unreadable.json');
const stat = (channel: string) => ({ channel, size: 10, mtimeMs: 3 });
const record = () => ({ revision: 7, channels: [stat('main'), stat('t1')] });

/** A conversation with its channels, and `text` (when given) as the record file. */
async function conversationWithRecord(text?: string) {
  const channels = openConversation({ folder: folder() });

  await seedChannels(channels);

  if (text !== undefined) await writeFile(recordFile(), text);

  return channels.migrations();
}

const posix = describe.skipIf(process.platform === 'win32');

describe('the record file', () => {
  it('is written whole, with no temporary file left, and read back', async () => {
    const migrations = await conversationWithRecord();

    await migrations.noteUnreadable(record());

    expect(await filesOf(folder())).toContain('channels.unreadable.json');
    expect((await filesOf(folder())).filter((name) => name.endsWith('.replace'))).toEqual([]);
    expect(JSON.parse(await readFile(recordFile(), 'utf8'))).toEqual({ version: 1, ...record() });
    expect(await migrations.unreadable()).toEqual(record());
  });

  it('is not the marker: the record does not make a replacement unfinished', async () => {
    const migrations = await conversationWithRecord();

    await migrations.noteUnreadable(record());

    expect(await migrations.unfinished()).toBe(false);
    expect(await migrations.pending()).toEqual([]);
  });

  it('is removed by an empty record, and nothing is made when there was none', async () => {
    const migrations = await conversationWithRecord();

    await migrations.noteUnreadable({ revision: 7, channels: [] });
    expect(await filesOf(folder())).not.toContain('channels.unreadable.json');

    await migrations.noteUnreadable(record());
    await migrations.noteUnreadable({ revision: 7, channels: [] });
    expect(await filesOf(folder())).not.toContain('channels.unreadable.json');
  });

  it('goes with the conversation when it is deleted', async () => {
    const store = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });
    const conversation = path.join(temp.path(), 'conversations', first);
    const log = store.channel({ id: first, channel: 'main' });

    await log.append({ channel: 'main', type: 'opened', cursor: 's0', at: 0 });
    await store.migrateChannels(first).noteUnreadable(record());
    expect(await readdir(conversation)).toContain('channels.unreadable.json');

    await store.delete(first);

    expect(await store.migrateChannels(first).unreadable()).toBeUndefined();
    await expect(lstat(conversation)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('a record that names more channels than a marker may', () => {
  it.each([
    ['channels', { revision: 7, channels: [stat('main'), stat('t1'), stat('t2')] }],
    [
      'failure sizes',
      {
        revision: 7,
        channels: [],
        failure: { reason: 'failed', sizes: [stat('main'), stat('t1'), stat('t2')] },
      },
    ],
  ])('keeps none, removes the one kept and does not throw (%s)', async (_name, big) => {
    const migrations = await conversationWithRecord();

    await migrations.noteUnreadable(record());
    expect(await filesOf(folder())).toContain('channels.unreadable.json');

    await expect(
      keepUnreadableRecord({ file: recordFile(), folder: folder(), record: big, max: 2 }),
    ).resolves.toBeUndefined();

    expect(await filesOf(folder())).not.toContain('channels.unreadable.json');
    expect(await migrations.unreadable()).toBeUndefined();
  });

  it('keeps one that is at the cap', async () => {
    const migrations = await conversationWithRecord();

    await keepUnreadableRecord({ file: recordFile(), folder: folder(), record: record(), max: 2 });

    expect(await migrations.unreadable()).toEqual(record());
  });
});

describe('statChannelFiles', () => {
  it('lists every channel once, over more files than one batch', async () => {
    await mkdir(folder(), { recursive: true });

    const names = Array.from(
      { length: STAT_CONCURRENCY * 2 + 5 },
      (_, index) => `n${String(index)}`,
    );

    for (const name of names) await writeFile(path.join(folder(), `${name}.jsonl`), 'x\n');

    const stats = await statChannelFiles(folder());

    expect(stats.map(({ channel }) => channel).sort()).toEqual([...names].sort());
    expect(stats.every(({ size }) => size === 2)).toBe(true);
  });
});

describe('a record that cannot be used is no record', () => {
  it.each([
    ['not JSON', 'channels main'],
    ['empty', ''],
    ['another version', JSON.stringify({ version: 2, revision: 7, channels: [] })],
    ['no revision', JSON.stringify({ version: 1, channels: [stat('main')] })],
    ['a negative revision', JSON.stringify({ version: 1, revision: -1, channels: [stat('main')] })],
    [
      'a fractional revision',
      JSON.stringify({ version: 1, revision: 1.5, channels: [stat('main')] }),
    ],
    [
      'a channel twice',
      JSON.stringify({ version: 1, revision: 7, channels: [stat('main'), stat('main')] }),
    ],
    [
      'a name that is no node id',
      JSON.stringify({ version: 1, revision: 7, channels: [stat('../x')] }),
    ],
    [
      'a negative size',
      JSON.stringify({ version: 1, revision: 7, channels: [{ ...stat('main'), size: -1 }] }),
    ],
  ])('is ignored when it is %s, and a later write replaces it', async (_name, text) => {
    const migrations = await conversationWithRecord(text);

    expect(await migrations.unreadable()).toBeUndefined();

    await migrations.noteUnreadable(record());

    expect(await migrations.unreadable()).toEqual(record());
  });

  it('is ignored when it is over the size of a marker, and left as it is', async () => {
    const migrations = await conversationWithRecord(' '.repeat(MAX_MARKER_BYTES + 1));

    expect(await migrations.unreadable()).toBeUndefined();
    expect((await lstat(recordFile())).size).toBe(MAX_MARKER_BYTES + 1);
  });
});

posix('a record that is not a regular file', () => {
  it('is ignored when it is a link, and neither the link nor its target is touched', async () => {
    const migrations = await conversationWithRecord();
    const target = path.join(temp.path(), 'elsewhere.json');
    const text = JSON.stringify({ version: 1, ...record() });

    await writeFile(target, text);
    await symlink(target, recordFile());

    expect(await migrations.unreadable()).toBeUndefined();
    expect((await lstat(recordFile())).isSymbolicLink()).toBe(true);
    expect(await readFile(target, 'utf8')).toBe(text);
  });
});

describe('a record that cannot be written', () => {
  it('does not throw, and leaves no temporary file', async () => {
    const migrations = await conversationWithRecord();

    // A folder where the file goes: the rename is refused.
    await mkdir(recordFile());

    await expect(migrations.noteUnreadable(record())).resolves.toBeUndefined();
    expect(await migrations.unreadable()).toBeUndefined();
    expect(await readdir(folder())).not.toContain('channels.unreadable.json.replace');
  });
});
