import { mkdir, readdir, readFile, stat, symlink } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { first, lineBytes } from '@sheavly/testing/store/channel-entries.fake';
import { logOf, newChannel } from '@sheavly/testing/store/channel-set-contract.fake';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { writeTextFile } from '../../json-file/json-file.helper.js';
import {
  breaksAfter,
  fileStoreIn,
  readAll,
  rejectionOf,
} from '../../testing/channel-files.fake.js';
import { filesOf, openConversation, snapshotOf } from '../../testing/channel-migration.fake.js';
import { failAtSet, truncateAtVerify } from '../../testing/channel-set.fake.js';
import { expectPrivate, useTempFolder } from '../../testing/temp-folder.fake.js';
import type { ChannelSetStepHook } from '../channel-set.types.js';

const temp = useTempFolder('channel-add-');
const folder = () => path.join(temp.path(), 'conversations', first);
const treeLog = () => logOf({ channel: 'tree', count: 4 });
const treeIn = (entries: ChannelEntry[] = treeLog()) => newChannel({ channel: 'tree', entries });
const sizeOf = (entries: ChannelEntry[]) => entries.reduce((sum, e) => sum + lineBytes(e), 0);
const earlier = () => [
  ...logOf({ channel: 'main', count: 3 }),
  ...logOf({ channel: 'cmd-1', count: 2 }),
];

/** A conversation with an index and the channels of an earlier layout: a main agent and a command. */
async function conversationWithChannels(limits: Parameters<typeof fileStoreIn>[0]['limits'] = {}) {
  const store = fileStoreIn({ folder: temp.path(), limits });
  const channelOf = (channel: string, count: number) =>
    newChannel({ channel, entries: logOf({ channel, count }) });

  await store.writeIndex(indexOf(first, 10));
  await store.createChannels({
    id: first,
    channels: [channelOf('main', 3), channelOf('cmd-1', 2)],
  });

  return store;
}

describe('adding a channel to a conversation that has channels, on disk', () => {
  it('writes the one log beside the others, which stay exactly as they were, with no staging left', async () => {
    const store = await conversationWithChannels();
    const before = await snapshotOf(folder());

    expect(await store.addChannel({ id: first, channel: treeIn() })).toEqual({ created: true });

    const after = await snapshotOf(folder());

    expect(await readAll({ store, channel: 'tree' })).toEqual(treeLog());
    expect(await filesOf(folder())).toEqual([
      'channels/cmd-1.jsonl',
      'channels/main.jsonl',
      'channels/tree.jsonl',
      'index.json',
    ]);

    for (const file of ['channels/main.jsonl', 'channels/cmd-1.jsonl', 'index.json']) {
      expect(after[file]).toBe(before[file]);
    }
  });

  it.skipIf(process.platform === 'win32')('makes the log private', async () => {
    const store = await conversationWithChannels();

    await store.addChannel({ id: first, channel: treeIn() });
    await expectPrivate(path.join(folder(), 'channels', 'tree.jsonl'));
  });

  it('answers created: false for a log that is there, and touches nothing', async () => {
    const store = await conversationWithChannels();

    await store.addChannel({ id: first, channel: treeIn() });

    const file = path.join(folder(), 'channels', 'tree.jsonl');
    const kept = { time: (await stat(file)).mtimeMs, files: await snapshotOf(folder()) };
    const longer = treeIn(logOf({ channel: 'tree', count: 9 }));

    expect(await store.addChannel({ id: first, channel: longer })).toEqual({ created: false });
    expect((await stat(file)).mtimeMs).toBe(kept.time);
    expect(await snapshotOf(folder())).toEqual(kept.files);
  });

  it.each([
    {
      cut: 'the read-back finds a log that lost its last line',
      step: () =>
        truncateAtVerify({
          conversation: folder(),
          channel: 'tree',
          staging: 'channels.adding',
        }),
    },
    { cut: 'the disk fails before the rename', step: () => failAtSet('commit') },
    { cut: 'the disk fails while the log is written', step: () => failAtSet('write', 'tree') },
  ])('leaves the conversation as it was when $cut', async ({ step }) => {
    await conversationWithChannels();

    const before = await snapshotOf(folder());
    const added = openConversation({ folder: folder() }).addOne({
      channel: treeIn(),
      step: step(),
    });

    await expect(added).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(await snapshotOf(folder())).toEqual(before);
  });

  it('leaves the conversation as it was when the entries throw, without telling what they held', async () => {
    await conversationWithChannels();

    const before = await snapshotOf(folder());
    const entries = breaksAfter({
      entries: treeLog().slice(0, 2),
      text: 'private text of an entry',
    });
    const adding = openConversation({ folder: folder() }).addOne({
      channel: { channel: 'tree', entries },
    });

    const failure = await rejectionOf(adding);

    expect(failure).toMatchObject({ reason: 'failed' });
    expect(String(failure).includes('private text')).toBe(false);
    expect(await snapshotOf(folder())).toEqual(before);
  });

  it('puts the staged file itself in place with one rename, never writing the live log in pieces', async () => {
    await conversationWithChannels();

    const inodes: Record<string, number> = {};
    const watching: ChannelSetStepHook = async ({ step }) => {
      const staged = path.join(folder(), 'channels.adding', 'tree.jsonl');
      const live = path.join(folder(), 'channels', 'tree.jsonl');

      if (step === 'commit') {
        inodes.staged = (await stat(staged)).ino;
        expect(await readdir(path.join(folder(), 'channels'))).not.toContain('tree.jsonl');
      }

      if (step === 'sync') inodes.placed = (await stat(live)).ino;
    };

    await openConversation({ folder: folder() }).addOne({ channel: treeIn(), step: watching });

    expect(inodes.staged).toBeDefined();
    expect(inodes.placed).toBe(inodes.staged);
  });

  it('keeps a log that was renamed when the last folder sync fails, and a retry changes nothing', async () => {
    const store = await conversationWithChannels();
    const channels = openConversation({ folder: folder() });
    const failure = await rejectionOf(
      channels.addOne({ channel: treeIn(), step: failAtSet('sync') }),
    );

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(String(failure)).not.toContain(temp.path());
    expect(await readAll({ store, channel: 'tree' })).toEqual(treeLog());

    const after = await snapshotOf(folder());

    expect(await channels.addOne({ channel: treeIn() })).toEqual({ created: false });
    expect(await snapshotOf(folder())).toEqual(after);
  });

  it('clears a staging folder a dead add left, whatever is in it', async () => {
    const store = await conversationWithChannels();
    const stray = path.join(folder(), 'channels.adding', 'tree.jsonl');

    await writeTextFile({ file: stray, text: 'half a log, cut off' });

    expect(await store.addChannel({ id: first, channel: treeIn() })).toEqual({ created: true });
    expect(await readAll({ store, channel: 'tree' })).toEqual(treeLog());
    expect(await readdir(folder())).not.toContain('channels.adding');
  });

  it('leaves the staging folder of a cut channel set alone: each run clears only its own', async () => {
    const store = await conversationWithChannels();
    const setLeftover = path.join(folder(), 'channels.importing', 'tree.jsonl');

    await writeTextFile({ file: setLeftover, text: 'half of a set, cut off' });
    await store.addChannel({ id: first, channel: treeIn() });

    expect(await readFile(setLeftover, 'utf8')).toBe('half of a set, cut off');
  });

  it('refuses a log another process made after the first look, and leaves that file as it was', async () => {
    await conversationWithChannels();

    const live = path.join(folder(), 'channels', 'tree.jsonl');
    const theirs = '{"their":"tree"}\n';
    const racing: ChannelSetStepHook = async ({ step }) => {
      if (step === 'commit') await writeTextFile({ file: live, text: theirs });
    };
    const added = await openConversation({ folder: folder() }).addOne({
      channel: treeIn(),
      step: racing,
    });

    expect(added).toEqual({ created: false });
    expect(await readFile(live, 'utf8')).toBe(theirs);
    expect(await readdir(folder())).not.toContain('channels.adding');
    expect(await readdir(path.join(folder(), 'channels'))).toEqual([
      'cmd-1.jsonl',
      'main.jsonl',
      'tree.jsonl',
    ]);
  });

  it.skipIf(process.platform === 'win32').each([
    { what: 'a link to a folder', make: 'link' },
    { what: 'a file', make: 'file' },
  ])(
    'refuses a conversation whose channels are $what, and writes nothing through it',
    async ({ make }) => {
      const store = fileStoreIn({ folder: temp.path() });
      const outside = path.join(temp.path(), 'outside');
      const channels = path.join(folder(), 'channels');

      await store.writeIndex(indexOf(first, 10));
      await mkdir(outside);

      if (make === 'link') await symlink(outside, channels);
      else await writeTextFile({ file: channels, text: 'not a folder' });

      await expect(store.addChannel({ id: first, channel: treeIn() })).rejects.toMatchObject({
        name: 'StoreError',
        reason: 'failed',
      });
      expect(await readdir(outside)).toEqual([]);
      expect(await readdir(folder())).not.toContain('channels.adding');
    },
  );

  it('refuses with quota a log past the room the other channels leave, and leaves nothing', async () => {
    const room = sizeOf(earlier()) + sizeOf(treeLog()) - 1;
    const store = await conversationWithChannels({ conversationBytes: room });
    const before = await snapshotOf(folder());

    await expect(store.addChannel({ id: first, channel: treeIn() })).rejects.toMatchObject({
      reason: 'quota',
    });
    expect(await snapshotOf(folder())).toEqual(before);
  });

  it('counts and appends to the new channel as to any, after a first look at none', async () => {
    const store = await conversationWithChannels({ conversationChannels: 3 });
    const log = store.channel({ id: first, channel: 'tree' });
    const stray = { channel: 'other', cursor: 's0', type: 'opened', at: 0 };

    expect(await log.head()).toEqual({ count: 0, newest: undefined });
    await store.addChannel({ id: first, channel: treeIn() });
    expect(await log.head()).toMatchObject({ count: 4, newest: { cursor: 's3' } });
    await log.append({ channel: 'tree', cursor: 's4', type: 'updated', at: 5 });
    // Three channels are all the conversation may have: the count was made again from disk.
    await expect(
      store.channel({ id: first, channel: 'other' }).append(stray),
    ).rejects.toMatchObject({
      reason: 'quota',
    });
  });

  it('is not_found for a deleted conversation, and makes no folder again', async () => {
    const store = await conversationWithChannels();

    await store.delete(first);
    await expect(store.addChannel({ id: first, channel: treeIn() })).rejects.toMatchObject({
      reason: 'not_found',
    });
    await expect(stat(folder())).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
