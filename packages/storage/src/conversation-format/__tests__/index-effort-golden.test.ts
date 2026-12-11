import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixturesFolder } from '../../testing/format-fixture.fake.js';
import { indexTextOf, openIndexWorld } from '../../testing/index-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';

const temp = useTempFolder('index-effort-golden-');

/**
 * The output of the step on the fixture `v3/old-index`, committed once: the index the step writes,
 * byte for byte. A change to what the step writes (a key, its order, the formatting) fails here, and
 * the change that does it freezes a copy of the step first and updates the pins with a reason.
 */
const GOLDEN_HASH = '129042d86ea45d3ba6993f3d275bcf1c566d462a1c4919d825ee2a9e94185805';

const golden = async () =>
  readFile(path.join(fixturesFolder(), 'golden', 'index-effort.json'), 'utf8');

describe('the golden output of the index effort step', () => {
  it('is the bytes that were committed', async () => {
    expect(
      createHash('sha256')
        .update(await golden())
        .digest('hex'),
    ).toBe(GOLDEN_HASH);
  });

  it('is what the chain makes of the fixture v3/old-index', async () => {
    const world = await openIndexWorld({ root: temp.path() });

    await world.runner.makeCurrent(world.id);

    expect(await indexTextOf(world.folder)).toBe(await golden());
  });

  it('is not the fixture it came from: the golden holds effort where the fixture holds mode', async () => {
    const world = await openIndexWorld({ root: temp.path() });

    expect(await indexTextOf(world.folder)).not.toBe(await golden());
  });
});
