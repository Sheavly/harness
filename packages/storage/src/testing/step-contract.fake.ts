import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { FORMAT_STEPS, FORMAT_VERSION } from '../conversation-format/format-steps.helper.js';
import { readFormatVersion } from '../conversation-format/format-version.helper.js';
import { snapshotOf } from './channel-migration.fake.js';
import { firstAccesses } from './first-accesses.fake.js';
import { refusalOf } from './format-world.fake.js';
import type { CrashWorld, OpenWorld } from './step-crash.types.js';

/** What a world of a test of a step must give: where it is made and what the chain does to it. */
type StepContract = {
  /** The step's place in the shipped chain. */
  index: number;
  open: OpenWorld;
  /** A folder for a world named `name`, inside the test's own. */
  root: (name: string) => string;
  /** What the first access of the world reports: the versions it moved from and to, and how many steps. */
  upgraded: { from: number; to: number; steps: number };
  /** A channel the world has, which a read of the first access names. */
  channel: string;
  /** Files the chain adds to the conversation's folder, by name; what it reads is left byte for byte. */
  added: string[];
};

/** A run over a conversation that reads as the latest version steps nowhere and writes nothing. */
export async function expectRunWritesNothing(world: CrashWorld): Promise<void> {
  const settled = await snapshotOf(world.folder);

  expect(await world.runner.makeCurrent(world.id)).toEqual({
    from: FORMAT_VERSION,
    to: FORMAT_VERSION,
    steps: 0,
    current: true,
  });
  expect(await snapshotOf(world.folder)).toEqual(settled);
}

/**
 * Registers what every step of the shipped chain keeps: the version moves only after its work is in
 * place and has passed its check, a result that fails the check is refused and leaves nothing, a
 * second run writes nothing, and the decorated store runs the chain at the first access.
 */
export function registerStepContract(contract: StepContract): void {
  const { index, open, root, upgraded, channel, added } = contract;
  const step = FORMAT_STEPS[index];
  const name = step?.name ?? '';

  describe(`the ${name} step, as every step of the chain`, () => {
    it('moves the version only after its work is in place and has passed the check', async () => {
      const seen: { channels: string[]; version: number | undefined }[] = [];
      const { folder } = await open({ root: root('after'), seed: false });
      const world = await open({
        root: root('after'),
        hook: async (reached) => {
          if (reached.point !== 'before_version' || reached.step !== name) return;

          seen.push({
            channels: await readdir(path.join(folder, 'channels')),
            version: await readFormatVersion({ folder }),
          });
        },
      });

      await world.runner.makeCurrent(world.id);

      expect(seen).toHaveLength(1);
      expect(seen[0]?.channels).toContain('tree.jsonl');
      expect(seen[0]?.version).toBeUndefined();
      expect(await readFormatVersion({ folder })).toBe(FORMAT_VERSION);
    });

    it('is refused as failed, with no version and no tree, when its result does not pass its check', async () => {
      const failing: FormatStep[] = step
        ? [{ ...step, run: async () => undefined, verify: (files) => step.verify(files) }]
        : [];
      const world = await open({
        root: root('check'),
        steps: [...FORMAT_STEPS.slice(0, index), ...failing],
      });

      expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe(
        'step_check_failed',
      );
      expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
      expect(await world.store.channels(world.id)).not.toContain('tree');
    });

    it('does not run again: a second run writes nothing', async () => {
      const world = await open({ root: root('again') });

      await world.runner.makeCurrent(world.id);
      await expectRunWritesNothing(world);
    });

    it('leaves what it reads as it was, and adds only what it makes', async () => {
      const world = await open({ root: root('adds') });
      const before = await snapshotOf(world.folder);

      await world.runner.makeCurrent(world.id);

      const after = await snapshotOf(world.folder);

      for (const [file, bytes] of Object.entries(before)) expect(after[file]).toBe(bytes);

      expect(Object.keys(after).filter((file) => !(file in before))).toEqual(
        expect.arrayContaining(added),
      );
    });

    it.each(firstAccesses(channel))(
      'is run by the decorated store at the first %s',
      async (access, read) => {
        const world = await open({ root: root(`first-${access.replaceAll(' ', '-')}`) });

        await read(world);

        expect(await world.store.channels(world.id)).toContain('tree');
        expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
        expect(world.events.filter(({ kind }) => kind === 'upgraded')).toMatchObject([upgraded]);
      },
    );
  });
}
