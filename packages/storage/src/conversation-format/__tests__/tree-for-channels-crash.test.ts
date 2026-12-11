import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { channelShapeOf } from '@sheavly/testing/store/channel-shape.fake';
import { openChannelsWorld } from '../../testing/channels-world.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import {
  failingAfterFirst,
  registerCrashScenarios,
  restartReachesCleanEnd,
} from '../../testing/step-crash.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('tree-for-channels-crash-');
const scenarios = {
  step: 'tree-for-channels',
  open: openChannelsWorld,
  crashed: () => path.join(temp.path(), 'crashed'),
  clean: () => path.join(temp.path(), 'clean'),
  versionAfter: 2,
  latest: FORMAT_VERSION,
  readsAs: 2,
};

useFixedClock();

/** The chain with its tree step cut short by a failure while the tree is staged. */
function chainFailingWhileStaging(): FormatStep[] {
  const [first, step] = FORMAT_STEPS;

  if (!first || !step) return [];

  const failing: FormatStep = {
    ...step,
    run: async ({ files, context }) => {
      const staged = async (tree: Parameters<typeof files.addChannel>[0]) =>
        files.addChannel({ ...tree, entries: failingAfterFirst(tree.entries) });

      await step.run({ context, files: { ...files, addChannel: staged } });
    },
  };

  return [first, failing];
}

registerCrashScenarios(scenarios);

describe('a tree step that fails while the tree is staged', () => {
  it('leaves no tree and no staging, and the next run gives the tree', async () => {
    const world = await openChannelsWorld({
      root: scenarios.crashed(),
      steps: chainFailingWhileStaging(),
    });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
    expect(await world.store.channels(world.id)).not.toContain('tree');
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect(await readdir(world.folder)).not.toContain('channels.adding');

    await restartReachesCleanEnd({ scenarios, stored: FORMAT_VERSION });
  });
});

describe('a conversation with a cut-short staging folder a crash left', () => {
  it('has it cleared, and is given its tree', async () => {
    const world = await openChannelsWorld({ root: scenarios.crashed() });
    const staging = path.join(world.folder, 'channels.adding');

    await mkdir(staging);
    await writeFile(
      path.join(staging, 'tree.jsonl'),
      '{"cursor":"s0","at":1,"channel":"tree","type":"opened"}\n{"cursor":"s1',
    );
    await world.runner.makeCurrent(world.id);

    expect(await readdir(world.folder)).not.toContain('channels.adding');
    expect(await channelShapeOf({ store: world.store, id: world.id })).toEqual(
      await restartCleanShape(),
    );
  });
});

/** The channels a conversation that is never cut short ends with. */
async function restartCleanShape() {
  const clean = await openChannelsWorld({ root: scenarios.clean() });

  await clean.runner.makeCurrent(clean.id);

  return channelShapeOf({ store: clean.store, id: clean.id });
}
