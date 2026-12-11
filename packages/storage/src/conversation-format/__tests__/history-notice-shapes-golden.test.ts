import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixturesFolder, hashOfFolder } from '../../testing/format-fixture.fake.js';
import { AGENT_CURRENT, AGENT_OLD, MAIN_HISTORY } from '../../testing/history-world.constants.js';
import {
  expectHistory,
  fixtureText,
  goldenText,
  openHistoryWorld,
} from '../../testing/history-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';

const temp = useTempFolder('history-notice-shapes-golden-');

/**
 * The output of the step on the fixture `v4/old-notices`, committed once and written by hand from
 * what the old shape means: the histories the step writes, byte for byte. A change to what the step
 * writes (a key, its order, the formatting) fails here, and the change that does it freezes a copy of
 * the step first and updates the pins with a reason.
 */
const GOLDEN_HASH = 'ec65315176e27d9a89bac7f76ce26ea255a9c90870260502e96216a715c42c43';

describe('the golden output of the history notice shapes step', () => {
  it('is the bytes that were committed', async () => {
    expect(await hashOfFolder(path.join(fixturesFolder(), 'golden', 'history-notice-shapes'))).toBe(
      GOLDEN_HASH,
    );
  });

  it('is what the chain makes of the fixture v4/old-notices, in every history it holds', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await world.runner.makeCurrent(world.id);

    const { folder } = world;

    await expectHistory({ folder, name: MAIN_HISTORY, form: 'new' });
    await expectHistory({ folder, name: AGENT_OLD, form: 'new' });
    await expectHistory({ folder, name: AGENT_CURRENT, form: 'old' });
  });

  it('is not the fixture it came from: the golden holds a kind where the fixture holds none', async () => {
    expect(await fixtureText(MAIN_HISTORY)).not.toBe(await goldenText(MAIN_HISTORY));
    expect(await fixtureText(AGENT_OLD)).not.toBe(await goldenText(AGENT_OLD));
  });
});
