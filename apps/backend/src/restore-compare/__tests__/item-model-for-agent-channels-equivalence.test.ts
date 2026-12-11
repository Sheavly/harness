import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import {
  bytesOf,
  chainStore,
  copiesOf,
  hostOverChain,
  settledBytesOf,
} from '../../testing/chain-copies.fake.js';
import { useCopyFolders } from '../../testing/restore-copies.fake.js';
import { compareStoredRestores } from '../compare-stored-restores.helper.js';

const { tempFolder, keptOnDisk } = useCopyFolders();

useFixedClock();

/**
 * A conversation the real runtime ran, in the item form throughout (the form every conversation a
 * release with the migration has opened is in), kept as `pristine` and copied onto `chain`.
 */
async function itemFormWorld() {
  const { workspace, id } = await keptOnDisk();
  const [pristine = '', chain = ''] = await copiesOf({ workspace, count: 2, tempFolder });

  return { id, pristine, chain };
}

describe('the chain on a conversation that is in the item form already', () => {
  it('writes its version file and nothing else, and its restores are equal before and after', async () => {
    const { id, pristine, chain } = await itemFormWorld();
    const before = await settledBytesOf(pristine);

    expect(await chainStore({ workspace: chain }).channels(id)).toContain('tree');

    const after = await settledBytesOf(chain);
    const version = path.join('conversations', id, 'format.json');

    expect(JSON.parse(after[version] ?? '')).toEqual({ version: 5 });
    expect(Object.keys(after).filter((name) => !(name in before))).toEqual([version]);

    for (const [name, bytes] of Object.entries(before)) expect(after[name]).toBe(bytes);

    for (const workspace of [pristine, chain]) {
      expect(await compareStoredRestores({ workspace, id, env: {} })).toMatchObject({
        result: 'equal',
      });
    }
  });

  it('changes nothing in a second access, keeps no original, and the host then has nothing to migrate', async () => {
    const { id, chain } = await itemFormWorld();

    await chainStore({ workspace: chain }).channels(id);

    const settled = await settledBytesOf(chain);

    expect(await chainStore({ workspace: chain }).channels(id)).toContain('tree');
    expect(await hostOverChain(chain).conversations.migrateStored(id)).toEqual({
      outcome: 'has_channels',
    });
    expect(await settledBytesOf(chain)).toEqual(settled);
    expect(
      Object.keys(await bytesOf(chain)).filter((name) => name.includes('before-items')),
    ).toEqual([]);
  });
});
