import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChannelEntry, NewChannel } from '@sheavly/core/store/store.types';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { channelShapeOf } from '@sheavly/testing/store/channel-shape.fake';
import { dyingAt, failingAt } from '../../testing/failing-step.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_STEPS } from '../format-steps.helper.js';
import type { FormatPoint } from '../format-upgrade.types.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('stream-to-channels-crash-');
const crashed = () => path.join(temp.path(), 'crashed');
const STEP = 'stream-to-channels';

/** What is on disk when a process died at a point: the version file and whether the channels are there. */
const CRASH_POINTS: Record<
  string,
  { point: FormatPoint; version: number | undefined; channels: boolean }
> = {
  'before the step runs': { point: 'before_run', version: undefined, channels: false },
  'after the channels are in place, before the check': {
    point: 'before_verify',
    version: undefined,
    channels: true,
  },
  'after the check, before the version moves': {
    point: 'before_version',
    version: undefined,
    channels: true,
  },
  'just after the version moved': { point: 'after_version', version: 1, channels: true },
};

/** The channels and the version a conversation that is never cut short ends with. */
async function cleanEnd() {
  const clean = await openStreamWorld({ root: path.join(temp.path(), 'clean') });

  await clean.runner.makeCurrent(clean.id);

  return channelShapeOf({ store: clean.store, id: clean.id });
}

/** A new process over what a crash or a failure left: it converts the conversation to the clean end. */
async function restartReachesCleanEnd() {
  const restarted = await openStreamWorld({ root: crashed(), seed: false });

  await restarted.runner.makeCurrent(restarted.id);

  expect(await channelShapeOf({ store: restarted.store, id: restarted.id })).toEqual(
    await cleanEnd(),
  );

  return restarted;
}

/** Entries of `channel` that end in a failure after the first: a disk that fails while a set is staged. */
async function* failingAfterFirst(
  entries: AsyncIterable<ChannelEntry>,
): AsyncGenerator<ChannelEntry> {
  let given = 0;

  for await (const entry of entries) {
    if (given === 1) throw new Error('disk failed');

    given += 1;
    yield entry;
  }
}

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

describe('a process that dies while the stream step upgrades a conversation', () => {
  it.each(Object.entries(CRASH_POINTS))(
    'leaves version 0 or a complete conversation %s, and the next process reaches the clean end',
    async (_name, expected) => {
      const death = dyingAt({ point: expected.point, step: STEP });
      const world = await openStreamWorld({ root: crashed(), hook: death.hook });

      void world.runner.makeCurrent(world.id);
      await death.reached;

      expect(await readFormatVersion({ folder: world.folder })).toBe(expected.version);
      expect((await world.store.channels(world.id)).includes('tree')).toBe(expected.channels);

      const restarted = await restartReachesCleanEnd();

      // A second run writes nothing, whatever the version file says.
      const settled = await snapshotOf(restarted.folder);

      await restarted.runner.makeCurrent(restarted.id);

      expect(await snapshotOf(restarted.folder)).toEqual(settled);
    },
  );

  it('does not run the step again for channels it made before the version moved: the file stays missing and means version 1', async () => {
    const death = dyingAt({ point: 'before_version', step: STEP });
    const world = await openStreamWorld({ root: crashed(), hook: death.hook });

    void world.runner.makeCurrent(world.id);
    await death.reached;

    const restarted = await openStreamWorld({ root: crashed(), seed: false });

    expect(await restarted.runner.makeCurrent(restarted.id)).toEqual({
      from: 1,
      to: 1,
      steps: 0,
      current: true,
    });
    expect(await readFormatVersion({ folder: restarted.folder })).toBeUndefined();
    expect(restarted.progress).toEqual([]);
  });
});

describe('a stream step that fails', () => {
  it.each(Object.entries(CRASH_POINTS).filter(([, { point }]) => point !== 'after_version'))(
    'is refused as failed and leaves what a crash does %s, and the next run reaches the clean end',
    async (_name, expected) => {
      const world = await openStreamWorld({
        root: crashed(),
        hook: failingAt({ point: expected.point, step: STEP }),
      });

      expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
      expect(await readFormatVersion({ folder: world.folder })).toBe(expected.version);

      await restartReachesCleanEnd();
    },
  );

  it('leaves no channel and no staging when its set fails half way, and the next run converts the conversation', async () => {
    const world = await openStreamWorld({ root: crashed(), steps: stepFailingWhileStaging() });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
    expect(await world.store.channels(world.id)).toEqual([]);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect((await readdir(world.folder)).filter((name) => name.startsWith('channels'))).toEqual([]);

    const restarted = await openStreamWorld({ root: crashed(), seed: false });

    expect(await restarted.runner.makeCurrent(restarted.id)).toEqual({
      from: 0,
      to: 1,
      steps: 1,
      current: true,
    });
    expect(await channelShapeOf({ store: restarted.store, id: restarted.id })).toEqual(
      await cleanEnd(),
    );
  });
});
