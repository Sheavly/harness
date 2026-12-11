import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { refusalOf } from '../../testing/format-world.fake.js';
import { indexTextOf, openIndexWorld } from '../../testing/index-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_STEPS } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('index-effort-check-');
const keyed = z.record(z.string(), z.unknown());

/** The shipped chain with the index effort step's work left undone but its check kept, or its work done wrongly. */
function chainWith(change: (step: FormatStep) => Partial<FormatStep>): FormatStep[] {
  const step = FORMAT_STEPS.find(({ name }) => name === 'index-effort');

  if (!step) return [];

  // The step is a class instance: its methods are not own properties, so a spread would drop them.
  const kept: FormatStep = {
    name: step.name,
    from: step.from,
    to: step.to,
    applies: async (files) => step.applies?.(files) ?? false,
    satisfied: async (files) => step.satisfied?.(files) ?? false,
    run: async (params) => step.run(params),
    verify: async (files) => step.verify(files),
  };

  return FORMAT_STEPS.map((each) => (each === step ? { ...kept, ...change(step) } : each));
}

describe('the check of the index effort step', () => {
  it("refuses a result that is not today's shape: the index is left as it was and no version 4 is written", async () => {
    const world = await openIndexWorld({
      root: temp.path(),
      steps: chainWith(() => ({ run: async () => undefined })),
    });
    const before = await indexTextOf(world.folder);

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('step_check_failed');
    expect(await indexTextOf(world.folder)).toBe(before);
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });

  it('refuses a result that still holds mode beside effort', async () => {
    const world = await openIndexWorld({
      root: temp.path(),
      steps: chainWith((step) => ({
        run: async (params) => {
          await step.run(params);

          const written = await params.files.readJsonDocument('index.json');

          if (written.state !== 'found') return;

          await params.files.replaceJsonDocument({
            name: 'index.json',
            value: { ...keyed.parse(written.value), mode: 'high' },
          });
        },
      })),
    });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('step_check_failed');
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });
});
