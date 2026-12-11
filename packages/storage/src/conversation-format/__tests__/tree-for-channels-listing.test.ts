import { chmod, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { openChannelsWorld } from '../../testing/channels-world.fake.js';
import { collect } from '../../testing/collect.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion, writeFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('tree-for-channels-listing-');
const isRoot = process.getuid?.() === 0;

useFixedClock();

type ChannelsWorld = Awaited<ReturnType<typeof openChannelsWorld>>;

/** A world stamped version 1, so only the tree step is asked about its channels. */
async function stampedWorld(name: string): Promise<ChannelsWorld> {
  const world = await openChannelsWorld({ root: path.join(temp.path(), name) });

  await writeFormatVersion({ folder: world.folder, version: 1 });

  return world;
}

/**
 * Reads the world's main history through the decorated store, which asks the chain first, and says
 * it read what the raw store holds: the call goes on as it would without the chain.
 */
async function expectHistoryRead(world: ChannelsWorld): Promise<void> {
  const raw = await collect(world.store.history({ id: world.id }).read());

  expect(raw.length).toBeGreaterThan(0);
  expect(await collect(world.upgrading.history({ id: world.id }).read())).toEqual(raw);
}

describe('a conversation whose channels cannot be listed when the chain asks about the tree', () => {
  it('is not refused when its channels entry is a file: no stamp, nothing written, the call goes on', async () => {
    const world = await stampedWorld('file');

    await rm(path.join(world.folder, 'channels'), { recursive: true });
    await writeFile(path.join(world.folder, 'channels'), 'not a folder');

    const before = await snapshotOf(world.folder);

    await expectHistoryRead(world);

    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
    expect(world.events).toEqual([]);
  });

  it.skipIf(isRoot)(
    'is not refused when its channels folder denies listing, and is asked again once it can be listed (not run as root)',
    async () => {
      const world = await stampedWorld('denied');
      const channels = path.join(world.folder, 'channels');

      await chmod(channels, 0o300);

      try {
        await expectHistoryRead(world);
      } finally {
        await chmod(channels, 0o700);
      }

      expect(await readFormatVersion({ folder: world.folder })).toBe(1);
      expect(world.events).toEqual([]);
      expect(await world.store.channels(world.id)).not.toContain('tree');

      // The call above was let through, so the history step, which rewrites a log a writer may hold, waits for the next process.
      expect(await world.upgrading.channels(world.id)).toContain('tree');
      expect(await readFormatVersion({ folder: world.folder })).toBe(4);
    },
  );
});
