import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import type { NewChannel } from '@sheavly/core/store/store.types';
import { refusalOf } from '../../testing/format-world.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import {
  failingAfterFirst,
  registerCrashScenarios,
  restartReachesCleanEnd,
} from '../../testing/step-crash.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('stream-to-channels-crash-');
const scenarios = {
  step: 'stream-to-channels',
  open: openStreamWorld,
  crashed: () => path.join(temp.path(), 'crashed'),
  clean: () => path.join(temp.path(), 'clean'),
  versionAfter: 1,
  latest: FORMAT_VERSION,
  readsAs: 2,
};

/** The shipped step, whose set is cut short by a failure while its second channel is staged. */
function stepFailingWhileStaging(): FormatStep[] {
  const [step] = FORMAT_STEPS;

  if (!step) return [];

  return [
    {
      ...step,
      run: async ({ files, context }) =>
        step.run({
          context,
          files: {
            ...files,
            createChannels: async (channels: readonly NewChannel[]) =>
              files.createChannels(
                channels.map((each, index) =>
                  index === 0 ? each : { ...each, entries: failingAfterFirst(each.entries) },
                ),
              ),
          },
        }),
    },
  ];
}

registerCrashScenarios(scenarios);

describe('a stream step that fails while its set is staged', () => {
  it('leaves no channel and no staging, and the next run converts the conversation', async () => {
    const world = await openStreamWorld({
      root: scenarios.crashed(),
      steps: stepFailingWhileStaging(),
    });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
    expect(await world.store.channels(world.id)).toEqual([]);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect((await readdir(world.folder)).filter((name) => name.startsWith('channels'))).toEqual([]);

    await restartReachesCleanEnd({ scenarios, stored: FORMAT_VERSION });
  });
});
