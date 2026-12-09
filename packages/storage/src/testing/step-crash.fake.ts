import { describe, expect, it } from 'vitest';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { channelShapeOf } from '@sheavly/testing/store/channel-shape.fake';
import type { FormatPoint } from '../conversation-format/format-upgrade.types.js';
import { readFormatVersion } from '../conversation-format/format-version.helper.js';
import { snapshotOf } from './channel-migration.fake.js';
import { dyingAt, failingAt } from './failing-step.fake.js';
import { refusalOf } from './format-world.fake.js';
import type { OpenWorld } from './step-crash.types.js';

/** What is on disk when a process died at `point`: the version file and whether the step's work is there. */
type CrashPoint = { point: FormatPoint; version: number | undefined; made: boolean };

/** Test-only: the crash points of a step, with the version it leaves just after it has moved it. */
function crashPointsOf(versionAfter: number): Record<string, CrashPoint> {
  return {
    'before the step runs': { point: 'before_run', version: undefined, made: false },
    'after the work is in place, before the check': {
      point: 'before_verify',
      version: undefined,
      made: true,
    },
    'after the check, before the version moves': {
      point: 'before_version',
      version: undefined,
      made: true,
    },
    'just after the version moved': { point: 'after_version', version: versionAfter, made: true },
  };
}

/** Test-only: entries that end in a failure after the first: a disk that fails while a set is staged. */
export async function* failingAfterFirst(
  entries: AsyncIterable<ChannelEntry>,
): AsyncGenerator<ChannelEntry> {
  let given = 0;

  for await (const entry of entries) {
    if (given === 1) throw new Error('disk failed');

    given += 1;
    yield entry;
  }
}

/** Where the scenarios of one step run: the worlds, their folders and what the step leaves. */
type CrashScenarios = {
  /** The step's name, as the runner's hook is told it. */
  step: string;
  open: OpenWorld;
  /** The folder a crash is played in, and the one a run that is never cut short is played in. */
  crashed: () => string;
  clean: () => string;
  /** The version the step's own version write leaves. */
  versionAfter: number;
};

/** The channels a conversation that is never cut short ends with. */
async function cleanEnd(scenarios: CrashScenarios) {
  const clean = await scenarios.open({ root: scenarios.clean() });

  await clean.runner.makeCurrent(clean.id);

  return channelShapeOf({ store: clean.store, id: clean.id });
}

/**
 * A new process over what a crash or a failure left: it reaches the clean end and then writes
 * nothing. `stored` is the version file after it: work that is whole with no version file reads as
 * the latest version and the file is not written for it, otherwise the file is written.
 */
export async function restartReachesCleanEnd(params: {
  scenarios: CrashScenarios;
  stored: number | undefined;
}) {
  const { scenarios, stored } = params;
  const restarted = await scenarios.open({ root: scenarios.crashed(), seed: false });

  await restarted.runner.makeCurrent(restarted.id);

  expect(await channelShapeOf({ store: restarted.store, id: restarted.id })).toEqual(
    await cleanEnd(scenarios),
  );

  const settled = await snapshotOf(restarted.folder);

  await restarted.runner.makeCurrent(restarted.id);

  expect(await snapshotOf(restarted.folder)).toEqual(settled);
  expect(await readFormatVersion({ folder: restarted.folder })).toBe(stored);

  return restarted;
}

/** The version file a restart leaves after a crash that left `expected`, when the chain ends at `latest`. */
function storedAfter(params: { expected: CrashPoint; latest: number }): number | undefined {
  const { expected, latest } = params;

  return expected.made && expected.version === undefined ? undefined : latest;
}

/**
 * Registers the scenarios every step has: a process that dies, and a step that fails, at each
 * point; both leave nothing or a whole step and the next process reaches the clean end.
 */
export function registerCrashScenarios(scenarios: CrashScenarios & { latest: number }): void {
  const { step, open, crashed, versionAfter, latest } = scenarios;
  const points = Object.entries(crashPointsOf(versionAfter));

  describe(`a process that dies while the ${step} step upgrades a conversation`, () => {
    it.each(points)(
      'leaves no work or a whole one %s, and the next process reaches the clean end',
      async (_name, expected) => {
        const death = dyingAt({ point: expected.point, step });
        const world = await open({ root: crashed(), hook: death.hook });

        void world.runner.makeCurrent(world.id);
        await death.reached;

        expect(await readFormatVersion({ folder: world.folder })).toBe(expected.version);
        // Both steps start from a conversation with no tree, so it is there when the work is.
        expect((await world.store.channels(world.id)).includes('tree')).toBe(expected.made);

        await restartReachesCleanEnd({
          scenarios,
          stored: storedAfter({ expected, latest }),
        });
      },
    );
  });

  describe(`a conversation the ${step} step made whole before the version moved`, () => {
    it('is not upgraded again: with no version file it reads as the latest version, and nothing runs', async () => {
      const death = dyingAt({ point: 'before_version', step });
      const world = await open({ root: crashed(), hook: death.hook });

      void world.runner.makeCurrent(world.id);
      await death.reached;

      const restarted = await open({ root: crashed(), seed: false });

      expect(await restarted.runner.makeCurrent(restarted.id)).toEqual({
        from: latest,
        to: latest,
        steps: 0,
        current: true,
      });
      expect(await readFormatVersion({ folder: restarted.folder })).toBeUndefined();
      expect(restarted.progress).toEqual([]);
    });
  });

  describe(`a ${step} step that fails`, () => {
    it.each(points.filter(([, { point }]) => point !== 'after_version'))(
      'is refused as failed and leaves what a crash does %s, and the next run reaches the clean end',
      async (_name, expected) => {
        const world = await open({
          root: crashed(),
          hook: failingAt({ point: expected.point, step }),
        });

        expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
        expect(await readFormatVersion({ folder: world.folder })).toBe(expected.version);

        await restartReachesCleanEnd({
          scenarios,
          stored: storedAfter({ expected, latest }),
        });
      },
    );
  });
}
