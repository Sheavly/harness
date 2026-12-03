import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChannelEntry, NewChannel } from '@sheavly/core/store/store.types';
import { first, lineBytes } from '@sheavly/testing/store/channel-entries.fake';
import {
  createLongerMain,
  logOf,
  newChannel,
} from '@sheavly/testing/store/channel-set-contract.fake';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { writeTextFile } from '../../json-file/json-file.helper.js';
import { makePrivateFolder } from '../../jsonl-file/new-file.helper.js';
import { filesOf, openConversation, snapshotOf } from '../../testing/channel-migration.fake.js';
import type { ChannelSetStepHook } from '../channel-set.types.js';
import { failAtSet, truncateAtVerify } from '../../testing/channel-set.fake.js';
import { expectPrivate, useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('channel-set-');
const folder = () => path.join(temp.path(), 'conversations', first);

/** A conversation with an index, a stream line and a history, as a pre-channel one is. */
async function storedConversation(
  limits: ConstructorParameters<typeof FileConversationStore>[0]['limits'] = {},
) {
  const store = new FileConversationStore({
    folder: temp.path(),
    onProblem: () => undefined,
    limits,
  });

  await store.writeIndex(indexOf(first, 10));
  await writeTextFile({ file: path.join(folder(), 'stream.jsonl'), text: '{"seq":0}\n' });
  await writeTextFile({ file: path.join(folder(), 'history.jsonl'), text: '{"seq":0}\n' });

  return store;
}

/** The set of a real conversation: its tree, an agent, a command (byte cursors) and its usage. */
function realSet(): { entries: Record<string, ChannelEntry[]>; set: () => NewChannel[] } {
  const entries: Record<string, ChannelEntry[]> = {
    tree: logOf({ channel: 'tree', count: 4 }),
    main: logOf({ channel: 'main', count: 3 }),
    usage: logOf({ channel: 'usage', count: 2 }),
    'cmd-1': [
      { channel: 'cmd-1', cursor: 'b0', type: 'opened', at: 0 },
      { channel: 'cmd-1', cursor: 'b120', type: 'closed', at: 1 },
    ],
  };

  return {
    entries,
    set: () =>
      Object.entries(entries).map(([channel, each]) => newChannel({ channel, entries: each })),
  };
}

async function readAll(params: {
  store: FileConversationStore;
  channel: string;
}): Promise<ChannelEntry[]> {
  const all: ChannelEntry[] = [];

  for await (const entry of params.store.channel({ id: first, channel: params.channel }).read()) {
    all.push(entry);
  }

  return all;
}

describe('creating the channels of a conversation on disk', () => {
  it('writes a tree, an agent, a command and a usage channel, and reads them back identically', async () => {
    const store = await storedConversation();
    const { entries, set } = realSet();

    expect(await store.createChannels({ id: first, channels: set() })).toEqual({ created: true });

    for (const [channel, expected] of Object.entries(entries)) {
      expect(await readAll({ store, channel })).toEqual(expected);
    }

    expect((await store.channels(first)).toSorted()).toEqual(['cmd-1', 'main', 'tree', 'usage']);
    expect(
      (await store.migrateChannels(first).statChannels()).map((s) => s.channel).toSorted(),
    ).toEqual(['cmd-1', 'main', 'tree', 'usage']);
    // Only the logs: the `.idx` caches are rebuilt by whoever reads, and no staging is left.
    expect(await filesOf(folder())).toEqual([
      'channels/cmd-1.jsonl',
      'channels/main.jsonl',
      'channels/tree.jsonl',
      'channels/usage.jsonl',
      'history.jsonl',
      'index.json',
      'stream.jsonl',
    ]);
  });

  it.skipIf(process.platform === 'win32')('makes private files in a private folder', async () => {
    const store = await storedConversation();

    await store.createChannels({ id: first, channels: realSet().set() });

    await expectPrivate(path.join(folder(), 'channels', 'main.jsonl'));
    expect((await stat(path.join(folder(), 'channels'))).mode & 0o777).toBe(0o700);
  });

  it('leaves nothing, and every other file as it was, when an iterable throws partway', async () => {
    const store = await storedConversation();
    const before = await snapshotOf(folder());
    const { set } = realSet();
    const broken = (async function* (): AsyncGenerator<ChannelEntry> {
      yield* logOf({ channel: 'cmd-2', count: 3 });
      await Promise.resolve();
      throw new Error('private text of an entry');
    })();

    const failure: unknown = await store
      .createChannels({
        id: first,
        channels: [...set().slice(0, 2), { channel: 'cmd-2', entries: broken }],
      })
      .catch((caughtError: unknown) => caughtError);

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(String(failure)).not.toContain('private text');
    expect(await snapshotOf(folder())).toEqual(before);
  });

  it('leaves nothing when a written log does not verify, or a step before the rename fails', async () => {
    await storedConversation();

    const before = await snapshotOf(folder());

    for (const step of [
      truncateAtVerify(folder()),
      failAtSet('commit'),
      failAtSet('write', 'main'),
    ]) {
      await expect(
        openConversation({ folder: folder() }).createSet({ channels: realSet().set(), step }),
      ).rejects.toMatchObject({ name: 'StoreError', reason: 'failed' });
      expect(await snapshotOf(folder())).toEqual(before);
    }
  });

  it('puts the staged folder itself in place with one rename, never moving the logs one by one', async () => {
    await storedConversation();

    let staged: number | undefined;
    let placed: number | undefined;
    const inodes: ChannelSetStepHook = async (reached) => {
      if (reached.step === 'commit') {
        staged = (await stat(path.join(folder(), 'channels.importing'))).ino;
        await expect(stat(path.join(folder(), 'channels'))).rejects.toMatchObject({
          code: 'ENOENT',
        });
      }

      if (reached.step === 'sync') placed = (await stat(path.join(folder(), 'channels'))).ino;
    };

    await openConversation({ folder: folder() }).createSet({
      channels: realSet().set(),
      step: inodes,
    });

    // A folder made anew and filled would be another inode; a rename keeps it.
    expect(staged).toBeDefined();
    expect(placed).toBe(staged);
  });

  it('keeps a committed set when the final folder sync fails, and a retry changes nothing', async () => {
    const store = await storedConversation();
    const { entries, set } = realSet();
    const channels = openConversation({ folder: folder() });
    const failure: unknown = await channels
      .createSet({ channels: set(), step: failAtSet('sync') })
      .catch((caughtError: unknown) => caughtError);

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(String(failure)).not.toContain(temp.path());

    for (const [channel, expected] of Object.entries(entries)) {
      expect(await readAll({ store, channel })).toEqual(expected);
    }

    expect(await readdir(folder())).not.toContain('channels.importing');

    const after = await snapshotOf(folder());

    expect(await channels.createSet({ channels: set() })).toEqual({ created: false });
    expect(await snapshotOf(folder())).toEqual(after);
  });

  it('clears a staging folder a crashed run left, and is not fooled by what is in it', async () => {
    const store = await storedConversation();
    const stray = path.join(folder(), 'channels.importing', 'zzz.jsonl');

    await writeTextFile({ file: stray, text: 'not a log\n' });

    expect(await store.channels(first)).toEqual([]);
    expect(await store.createChannels({ id: first, channels: realSet().set() })).toEqual({
      created: true,
    });
    expect((await readdir(folder())).toSorted()).toEqual([
      'channels',
      'history.jsonl',
      'index.json',
      'stream.jsonl',
    ]);
    expect(await readdir(path.join(folder(), 'channels'))).not.toContain('zzz.jsonl');
  });

  it('replaces a channels folder with nothing in it, and keeps one with something', async () => {
    const store = await storedConversation();

    await makePrivateFolder(path.join(folder(), 'channels'));
    expect(await store.createChannels({ id: first, channels: realSet().set() })).toEqual({
      created: true,
    });

    const after = await snapshotOf(folder());

    expect(await store.createChannels({ id: first, channels: realSet().set() })).toEqual({
      created: false,
    });
    expect(await snapshotOf(folder())).toEqual(after);
  });

  it('is a no-op the second time: the files and their times are the same', async () => {
    const store = await storedConversation();

    await store.createChannels({ id: first, channels: realSet().set() });

    const stats = async () =>
      Promise.all(
        ['tree', 'main'].map(async (name) =>
          stat(path.join(folder(), 'channels', `${name}.jsonl`)),
        ),
      );
    const before = await stats();
    const snapshot = await snapshotOf(folder());

    expect(await createLongerMain(store)).toEqual({ created: false });
    expect((await stats()).map((s) => s.mtimeMs)).toEqual(before.map((s) => s.mtimeMs));
    expect(await snapshotOf(folder())).toEqual(snapshot);
  });

  it('refuses a channel over the byte quota and leaves no channels and no staging', async () => {
    const { entries, set } = realSet();
    const room = (entries.tree ?? []).reduce((sum, each) => sum + lineBytes(each), 0) - 1;
    const store = await storedConversation({ channelBytes: room });
    const before = await snapshotOf(folder());

    await expect(store.createChannels({ id: first, channels: set() })).rejects.toMatchObject({
      reason: 'quota',
    });
    expect(await snapshotOf(folder())).toEqual(before);
  });

  it('refuses a deleted conversation without making its folder again', async () => {
    const store = await storedConversation();

    await store.delete(first);
    await expect(
      store.createChannels({ id: first, channels: realSet().set() }),
    ).rejects.toMatchObject({ reason: 'not_found' });
    await expect(stat(folder())).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses a deleted id by the store knowing it is deleted, even with an index on disk', async () => {
    const store = await storedConversation();

    await store.delete(first);
    // An index written after the delete (a stale writer) must not make the id creatable again.
    await store.writeIndex(indexOf(first, 10));
    await expect(
      store.createChannels({ id: first, channels: realSet().set() }),
    ).rejects.toMatchObject({ reason: 'not_found' });
    expect(await store.channels(first)).toEqual([]);
  });

  it('pulls the entries one at a time, writing as it goes, never holding a log whole', async () => {
    const store = await storedConversation();
    const total = 20_000;
    const file = path.join(folder(), 'channels.importing', 'main.jsonl');
    const sizes = new Map<number, number>();
    let produced = 0;
    let finished = false;
    const entries = (async function* (): AsyncGenerator<ChannelEntry> {
      for (const entry of logOf({ channel: 'main', count: total })) {
        // Asked for only when the writer is ready for another: what is on disk by now was written.
        if ([1, total / 2, total - 1].includes(produced)) {
          sizes.set(produced, (await stat(file)).size);
        }

        produced += 1;
        yield entry;
      }

      finished = true;
    })();

    await store.createChannels({ id: first, channels: [{ channel: 'main', entries }] });

    const written = (await stat(path.join(folder(), 'channels', 'main.jsonl'))).size;

    expect(finished).toBe(true);
    expect(produced).toBe(total);
    expect(sizes.get(1)).toBe(0);
    // Written in blocks while the producer still had entries to give.
    expect(sizes.get(total / 2)).toBeGreaterThan(0);
    expect(sizes.get(total - 1)).toBeGreaterThan(sizes.get(total / 2) ?? Infinity);
    expect(sizes.get(total - 1)).toBeLessThan(written);
    expect((await readAll({ store, channel: 'main' })).length).toBe(total);
  });

  it('counts and appends to what it created as to any channel, after a first look at none', async () => {
    const store = await storedConversation({ conversationChannels: 4 });
    const log = store.channel({ id: first, channel: 'main' });

    expect(await log.head()).toEqual({ count: 0, newest: undefined });
    await store.createChannels({ id: first, channels: realSet().set() });
    expect(await log.head()).toMatchObject({ count: 3, newest: { cursor: 's2' } });
    await log.append({ channel: 'main', cursor: 's3', type: 'updated', at: 5 });
    // The four channels are all the conversation may have: the count was made again from disk.
    await expect(
      store
        .channel({ id: first, channel: 'other' })
        .append({ channel: 'other', cursor: 's0', type: 'opened', at: 0 }),
    ).rejects.toMatchObject({ reason: 'quota' });
  });
});
