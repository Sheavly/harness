import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { listChannelFiles } from '../channel-files.helper.js';

const temp = useTempFolders();

async function touch(params: { folder: string; names: readonly string[] }): Promise<void> {
  for (const name of params.names) {
    await mkdir(path.dirname(path.join(params.folder, name)), { recursive: true });
    await writeFile(path.join(params.folder, name), '');
  }
}

describe('listChannelFiles', () => {
  it('lists the tree, the usage channel and each node, by name', async () => {
    const folder = await temp.make('replay');

    await touch({
      folder,
      names: [
        'channels/tree.jsonl',
        'channels/usage.jsonl',
        'channels/c3.jsonl',
        'channels/a1.jsonl',
      ],
    });

    const listed = await listChannelFiles(folder);

    expect(listed.map(({ channel }) => channel)).toEqual(['a1', 'c3', 'tree', 'usage']);
    expect(listed[0]?.file).toBe(path.join(folder, 'channels', 'a1.jsonl'));
  });

  it('lists nothing that is not a channel’s log: the files beside it, a migration’s folders and markers, a name no channel has', async () => {
    const folder = await temp.make('replay');

    await touch({
      folder,
      names: [
        'channels/a1.jsonl',
        'channels/a1.jsonl.idx',
        'channels/a1.full',
        'channels/a1.replace',
        'channels/tree.jsonl.replace',
        'channels/notes.txt',
        'channels/Bad Name.jsonl',
        'channels/.jsonl',
        'channels.importing/a9.jsonl',
        'channels.adding/a7.jsonl',
        'channels.before-items/a8.jsonl',
        'channels.migrating.json',
        'channels.unreadable.json',
        'events.jsonl',
        'index.json',
      ],
    });

    expect((await listChannelFiles(folder)).map(({ channel }) => channel)).toEqual(['a1']);
  });

  it('lists none for a folder with no channels, whether the folder is missing or empty', async () => {
    const folder = await temp.make('replay');

    expect(await listChannelFiles(folder)).toEqual([]);

    await mkdir(path.join(folder, 'channels'));

    expect(await listChannelFiles(folder)).toEqual([]);
  });

  it('does not take a folder named like a log for one', async () => {
    const folder = await temp.make('replay');

    await mkdir(path.join(folder, 'channels', 'a1.jsonl'), { recursive: true });

    expect(await listChannelFiles(folder)).toEqual([]);
  });
});
