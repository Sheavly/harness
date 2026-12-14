import { chmod, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { openChannelsWorld } from '../../testing/channels-world.fake.js';
import { collect } from '../../testing/collect.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FAILED_UPGRADE_MEMORY_MS } from '../format-chain.constants.js';
import { readFormatVersion, writeFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('tree-for-channels-listing-');
const isRoot = process.getuid?.() === 0;
const clock = useFixedClock();

type ChannelsWorld = Awaited<ReturnType<typeof openChannelsWorld>>;

/** A world stamped version 1, so only the tree step is asked about its channels. */
async function stampedWorld(name: string): Promise<ChannelsWorld> {
  const world = await openChannelsWorld({ root: path.join(temp.path(), name) });

  await writeFormatVersion({ folder: world.folder, version: 1 });

  return world;
}

describe('a conversation whose channels cannot be listed when the chain asks about the tree', () => {
  it('is refused when its channels entry is a file: no stamp, nothing written', async () => {
    const world = await stampedWorld('file');

    await rm(path.join(world.folder, 'channels'), { recursive: true });
    await writeFile(path.join(world.folder, 'channels'), 'not a folder');

    const before = await snapshotOf(world.folder);

    const refusal = await refusalOf(collect(world.upgrading.history({ id: world.id }).read()));

    expect(refusal.format).toBe('not_current');
    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
    expect(world.events.filter(({ kind }) => kind === 'refused')).toHaveLength(1);
  });

  it.skipIf(isRoot)(
    'is refused when its channels folder denies listing, and is made current once it can be listed (not run as root)',
    async () => {
      const world = await stampedWorld('denied');
      const channels = path.join(world.folder, 'channels');

      await chmod(channels, 0o300);

      try {
        expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('not_current');
      } finally {
        await chmod(channels, 0o700);
      }

      expect(await readFormatVersion({ folder: world.folder })).toBe(1);

      // The refusal is remembered while the files are unchanged: the listing again is what changed.
      clock.advance(FAILED_UPGRADE_MEMORY_MS);

      expect(await world.upgrading.channels(world.id)).toContain('tree');
      expect(await readFormatVersion({ folder: world.folder })).toBe(5);
    },
  );
});
