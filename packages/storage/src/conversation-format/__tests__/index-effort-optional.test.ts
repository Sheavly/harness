import { chmod, mkdir, rm, rmdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { IndexEffortStep } from '@sheavly/runtime/format-steps/index-effort/index-effort-step.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { collect } from '../../testing/collect.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { indexTextOf, openIndexWorld } from '../../testing/index-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FAILED_UPGRADE_MEMORY_MS } from '../format-chain.constants.js';
import { FORMAT_STEPS } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';
import { readUpgradeEvidence } from '../upgrade-evidence.helper.js';

const temp = useTempFolder('index-effort-optional-');
const clock = useFixedClock();
const STEP = 'index-effort';

type IndexWorld = Awaited<ReturnType<typeof openIndexWorld>>;

/** A conversation stamped 3 whose index is old, and a count of the times the index step is run. */
async function stampedWorld(name: string, steps?: Parameters<typeof openIndexWorld>[0]['steps']) {
  const runs: string[] = [];
  const world = await openIndexWorld({
    root: path.join(temp.path(), name),
    ...(steps && { steps }),
    hook: ({ point, step }) => {
      if (point === 'before_run' && step === STEP) runs.push(step);
    },
  });

  await writeFile(world.formatFile, '{"version":3}\n');

  return { world, runs };
}

/** The write cannot be made: its temporary file's name is taken by a folder, which cannot be removed as a file. */
async function blockTheWrite(world: IndexWorld): Promise<string> {
  const blocker = path.join(world.folder, 'index.json.replace');

  await mkdir(blocker);

  return blocker;
}

/** The conversation opens: its channels, its history and its index entry answer. */
async function expectOpens(world: IndexWorld): Promise<void> {
  expect(await world.upgrading.channels(world.id)).toContain('main');
  expect((await collect(world.upgrading.history({ id: world.id }).read())).length).toBe(1);
  expect(await world.upgrading.get(world.id)).toMatchObject({ id: world.id, effort: 'high' });
}

describe('an index that cannot be rewritten', () => {
  it('leaves the conversation open at version 3 with its old index, byte for byte', async () => {
    const { world } = await stampedWorld('opens');

    await blockTheWrite(world);

    const before = await snapshotOf(world.folder);
    const index = await indexTextOf(world.folder);

    await expectOpens(world);
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
    expect(await indexTextOf(world.folder)).toBe(index);
    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(world.events.filter(({ kind }) => kind === 'refused')).toEqual([]);
  });

  it('is attempted once however often the conversation is accessed, and told once', async () => {
    const { world, runs } = await stampedWorld('polled');

    await blockTheWrite(world);

    for (let access = 0; access < 50; access += 1) await world.upgrading.channels(world.id);

    expect(runs).toHaveLength(1);
    expect(world.events).toEqual([{ kind: 'step_skipped', id: world.id, step: STEP, from: 3 }]);
  });

  // The conversation was opened while the step was skipped, so the history step, which rewrites a
  // log a writer may hold, is not asked in this process: the version is the index step's, 4.
  it('is rewritten and stamped 4 at the next access once the memory has expired', async () => {
    const { world, runs } = await stampedWorld('expired');
    const blocker = await blockTheWrite(world);

    await world.upgrading.channels(world.id);
    await rmdir(blocker);
    await world.upgrading.channels(world.id);
    expect(runs).toHaveLength(1);

    clock.advance(FAILED_UPGRADE_MEMORY_MS);
    await world.upgrading.channels(world.id);

    expect(runs).toHaveLength(2);
    expect(await indexTextOf(world.folder)).toContain('"effort": "high"');
    expect(await indexTextOf(world.folder)).not.toContain('"mode"');
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
    expect(world.events.filter(({ kind }) => kind === 'upgraded')).toMatchObject([
      { from: 3, to: 4, steps: 1 },
    ]);
  });

  it('is tried again when the index is touched, without waiting for the memory', async () => {
    const { world, runs } = await stampedWorld('touched');
    const blocker = await blockTheWrite(world);

    await world.upgrading.channels(world.id);
    await rmdir(blocker);

    const later = (clock.at + 5000) / 1000;

    await utimes(path.join(world.folder, 'index.json'), later, later);
    await world.upgrading.channels(world.id);

    expect(runs).toHaveLength(2);
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
  });

  it('is skipped too when the check of the result fails, with the version left at 3', async () => {
    const world = await openIndexWorld({
      root: path.join(temp.path(), 'verify'),
      steps: [...FORMAT_STEPS.slice(0, 3), new IndexEffortStep()],
      hook: ({ point, step }) => {
        if (point === 'before_verify' && step === STEP) throw new Error('disk problem');
      },
    });

    await writeFile(world.formatFile, '{"version":3}\n');

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({
      from: 3,
      to: 3,
      current: false,
      skipped: STEP,
    });
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });

  it('is a refusal when the step is not optional, as before', async () => {
    const base = new IndexEffortStep();
    const strict = {
      name: base.name,
      from: base.from,
      to: base.to,
      applies: async (files: Parameters<typeof base.applies>[0]) => base.applies(files),
      satisfied: async (files: Parameters<typeof base.satisfied>[0]) => base.satisfied(files),
      run: async (params: Parameters<typeof base.run>[0]) => base.run(params),
      verify: async (files: Parameters<typeof base.verify>[0]) => base.verify(files),
    };
    const { world } = await stampedWorld('strict', [...FORMAT_STEPS.slice(0, 3), strict]);

    await blockTheWrite(world);

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    expect(world.events).toEqual([{ kind: 'refused', id: world.id, reason: 'upgrade_failed' }]);
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });

  it('does not move the evidence by a temporary file made and removed beside the index', async () => {
    const { world } = await stampedWorld('evidence');
    const before = await readUpgradeEvidence(world.folder);
    const temporary = path.join(world.folder, 'index.json.0000.tmp');

    await writeFile(temporary, 'x');
    await rm(temporary);

    expect(await readUpgradeEvidence(world.folder)).toBe(before);
  });
});

// Skipped as root, which writes into a folder whatever its mode.
describe.skipIf(process.getuid?.() === 0)('a conversation folder that cannot be written', () => {
  let locked: string | undefined;

  afterEach(async () => {
    if (locked !== undefined) await chmod(locked, 0o700);
    locked = undefined;
  });

  it('opens at version 3 with its old index, and is attempted once', async () => {
    const { world, runs } = await stampedWorld('read-only');
    const index = await indexTextOf(world.folder);

    await chmod(world.folder, 0o500);
    locked = world.folder;

    for (let access = 0; access < 5; access += 1) await expectOpens(world);

    expect(runs).toHaveLength(1);
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
    expect(await indexTextOf(world.folder)).toBe(index);
  });
});
