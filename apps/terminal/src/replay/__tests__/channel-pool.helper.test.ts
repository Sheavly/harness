import { rm } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { ReplayReadError } from '../../errors/replay.errors.js';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { mergeEntries } from '../channel-merge.helper.js';
import { openChannel } from '../channel-reader.helper.js';
import { FilePool } from '../file-pool.service.js';
import type { ChannelFile, ReplayEntry } from '../replay.types.js';
import { spyPool, writeManyChannels } from '../testing/many-channels.fake.js';

const temp = useTempFolders();

/** Every entry of `files` merged, read through `pool`, with each channel's damage. */
async function mergedThrough(params: { files: readonly ChannelFile[]; pool: FilePool }) {
  const channels = params.files.map((channel) => openChannel({ channel, pool: params.pool }));
  const entries: ReplayEntry[] = [];

  for await (const entry of mergeEntries(channels.map(({ entries: source }) => source))) {
    entries.push(entry);
  }

  return { entries, channels };
}

describe('reading more channels than files may be open', () => {
  it('merges 200 channels through a pool of 8 into what an unbounded read gives, never holding more than 8 open', async () => {
    const folder = await temp.make('replay');
    const files = await writeManyChannels({ folder, count: 200, perChannel: 3 });
    const wide = await mergedThrough({ files, pool: new FilePool({ limit: 1_000 }) });
    const spy = spyPool({ limit: 8 });
    const narrow = await mergedThrough({ files, pool: spy.pool });

    expect(narrow.entries).toHaveLength(600);
    expect(narrow.entries).toEqual(wide.entries);
    // The first pull asks every channel at once: the pool, not the caller, holds the line.
    expect(spy.peak()).toBe(8);
    expect(narrow.channels.every(({ damage }) => damage.invalidLineCount === 0)).toBe(true);
  });

  it('holds no file for a channel that waits: the same 200 channels with a pool of one', async () => {
    const folder = await temp.make('replay');
    const files = await writeManyChannels({ folder, count: 200, perChannel: 2 });
    const spy = spyPool({ limit: 1 });
    const { entries } = await mergedThrough({ files, pool: spy.pool });

    expect(entries).toHaveLength(400);
    expect(spy.peak()).toBe(1);
  });

  it('fails with a clear error when a channel’s file is gone between two reads, and says nothing of its content', async () => {
    const folder = await temp.make('replay');
    const files = await writeManyChannels({ folder, count: 3, perChannel: 2 });
    const spy = spyPool({
      limit: 2,
      // The first read of `a2` has its entries; its second, which looks for the end, finds no file.
      beforeRead: async ({ file, before }) => {
        if (file.endsWith('a2.jsonl') && before === 1) await rm(file);
      },
    });
    const run = mergedThrough({ files, pool: spy.pool });

    await expect(run).rejects.toBeInstanceOf(ReplayReadError);
    await expect(run).rejects.toThrow('Could not read channels/a2.jsonl: ENOENT');
  });
});
