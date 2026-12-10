import { rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { channelShapeOf, entryKindCounts } from '@sheavly/testing/store/channel-shape.fake';
import {
  bytesOf,
  copiesOf,
  expectSecondRunChangesNothing,
  migrateBothWays,
  migrateStoredThenAgain,
} from '../../testing/chain-copies.fake.js';
import { useCopyFolders } from '../../testing/restore-copies.fake.js';
import { compareStoredRestores } from '../compare-stored-restores.helper.js';

const { tempFolder, keptOnDisk } = useCopyFolders();

/**
 * A conversation the real runtime ran, with its stream and its history but no channels, on two
 * copies: `oldPath` for the old path and `chain` for the chain.
 */
async function streamOnlyWorld() {
  const { workspace, id } = await keptOnDisk();

  await rm(path.join(workspace, 'conversations', id, 'channels'), { recursive: true });

  const [oldPath = '', chain = ''] = await copiesOf({ workspace, count: 2, tempFolder });

  return { id, oldPath, chain };
}

describe('the chain and the old path on a conversation the real runtime ran, stored as a stream', () => {
  it('give the same channels and the same tree: the old path through the host, the chain at the first access', async () => {
    const { id, oldPath, chain } = await streamOnlyWorld();
    const { raw, opened } = await migrateBothWays({ id, oldPath, chain });
    const fromOld = await channelShapeOf({ store: raw, id });
    const fromChain = await channelShapeOf({ store: opened, id });

    expect(fromChain).toEqual(fromOld);
    expect(fromChain.length).toBeGreaterThan(2);
    expect(entryKindCounts(fromChain)).toEqual(entryKindCounts(fromOld));
  });

  it('restore equal both ways on each, and the chain leaves format.json at version 4 where the old path leaves none', async () => {
    const { id, oldPath, chain } = await streamOnlyWorld();

    await migrateBothWays({ id, oldPath, chain });

    for (const workspace of [oldPath, chain]) {
      expect(await compareStoredRestores({ workspace, id, env: {} })).toMatchObject({
        result: 'equal',
      });
    }

    const written = await bytesOf(path.join(chain, 'conversations', id));

    expect(await bytesOf(path.join(oldPath, 'conversations', id))).not.toHaveProperty(
      'format.json',
    );
    expect(JSON.parse(written['format.json'] ?? '')).toEqual({ version: 4 });
  });

  it('change nothing in a second run, and the host then finds the conversation has its channels', async () => {
    const { id, chain } = await streamOnlyWorld();

    await expectSecondRunChangesNothing({ id, workspace: chain });
  });
});

describe('the command that migrates a stored conversation, over the chain', () => {
  it('answers migrated for the conversation it converted, then has_channels, and shows the progress', async () => {
    const { id, chain } = await streamOnlyWorld();
    const statuses = await migrateStoredThenAgain({ workspace: chain, id });

    expect(statuses[0]).toMatchObject({ state: 'running', phase: 'planning', done: 0 });
    expect(statuses.at(-1)).toMatchObject({ state: 'running', phase: 'writing' });
    expect(statuses.at(-1)).toHaveProperty('total');
  });
});
