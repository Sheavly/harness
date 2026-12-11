import { describe, expect, it } from 'vitest';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { dyingAt, failingAt } from '../../testing/failing-step.fake.js';
import { indexTextOf, openIndexWorld } from '../../testing/index-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import type { FormatPoint } from '../format-upgrade.types.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('index-effort-crash-');
const STEP = 'index-effort';

/** What is on disk at each point: the index in its old or its new shape, and the version the file says. */
const POINTS: [string, FormatPoint, 'mode' | 'effort', number][] = [
  ['before the step runs', 'before_run', 'mode', 3],
  ['after the index is replaced, before the check', 'before_verify', 'effort', 3],
  ['after the check, before the version moves', 'before_version', 'effort', 3],
  ['just after the version moved', 'after_version', 'effort', 4],
];

/** A new process over what was left: it reaches the end, and then writes nothing. */
async function expectRestartReachesEnd(root: string): Promise<void> {
  const restarted = await openIndexWorld({ root, seed: false });

  await restarted.runner.makeCurrent(restarted.id);

  expect(await indexTextOf(restarted.folder)).toContain('"effort": "high"');
  expect(await indexTextOf(restarted.folder)).not.toContain('"mode"');
  expect(await readFormatVersion({ folder: restarted.folder })).toBe(5);

  const settled = await snapshotOf(restarted.folder);

  expect(await restarted.runner.makeCurrent(restarted.id)).toMatchObject({ steps: 0 });
  expect(await snapshotOf(restarted.folder)).toEqual(settled);
}

describe.each(POINTS)('a process that dies %s', (_name, point, key, version) => {
  it('leaves the old index or a whole new one, and the next process reaches the end', async () => {
    const death = dyingAt({ point, step: STEP });
    const world = await openIndexWorld({ root: temp.path(), hook: death.hook });

    void world.runner.makeCurrent(world.id);
    await death.reached;

    expect(await indexTextOf(world.folder)).toContain(`"${key}": "high"`);
    expect(await readFormatVersion({ folder: world.folder })).toBe(version);
    await expectRestartReachesEnd(temp.path());
  });
});

describe.each(POINTS.filter(([, point]) => point !== 'after_version'))(
  'a step that fails %s',
  (_name, point, key) => {
    it('is skipped, not refused: leaves one whole index, and the next run reaches the end', async () => {
      const world = await openIndexWorld({
        root: temp.path(),
        hook: failingAt({ point, step: STEP }),
      });

      expect(await world.runner.makeCurrent(world.id)).toMatchObject({
        current: false,
        skipped: STEP,
      });
      expect(await indexTextOf(world.folder)).toContain(`"${key}": "high"`);
      expect(await readFormatVersion({ folder: world.folder })).toBe(3);
      await expectRestartReachesEnd(temp.path());
    });
  },
);
