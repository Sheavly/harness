import { expect } from 'vitest';
import { FORMAT_VERSION } from '../conversation-format/format-steps.helper.js';
import { readFormatVersion } from '../conversation-format/format-version.helper.js';
import { snapshotOf } from './channel-migration.fake.js';
import { expectRunWritesNothing } from './step-contract.fake.js';
import type { CrashWorld } from './step-crash.types.js';

/**
 * Test-only: the world's conversation has its work done (an index in today's shape, and all the
 * rest in the form of the steps before `from`, the version the detector reads it as: 3 when it has
 * an index and no tree), so every step finds it satisfied: no step runs, only the version file is
 * written, and a second run writes nothing.
 */
export async function expectOnlyVersionFileWritten(params: {
  world: CrashWorld;
  from?: number;
}): Promise<void> {
  const { world, from = 3 } = params;
  const before = await snapshotOf(world.folder);

  expect(await world.runner.makeCurrent(world.id)).toEqual({
    from,
    to: FORMAT_VERSION,
    steps: FORMAT_VERSION - from,
    current: true,
  });
  expect(world.progress).toEqual([]);

  // Every file and folder but the version file is the same, by mode and by bytes; the version
  // file is there, private, and says the version the chain reached.
  const { 'format.json': stampBefore, ...otherBefore } = before;
  const { 'format.json': stamped, ...otherAfter } = await snapshotOf(world.folder);

  expect(stampBefore === undefined || stampBefore.startsWith('file')).toBe(true);
  expect(stamped).toMatch(/^file 600 /);
  expect(otherAfter).toEqual(otherBefore);
  expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
  await expectRunWritesNothing(world);
}
