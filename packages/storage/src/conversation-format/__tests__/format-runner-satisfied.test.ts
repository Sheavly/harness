import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { dyingAt, failingAt } from '../../testing/failing-step.fake.js';
import { testSteps } from '../../testing/format-steps.fake.js';
import {
  notesIn,
  openFormatWorld,
  plainNotes,
  refusalOf,
} from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FAILED_UPGRADE_MEMORY_MS } from '../format-chain.constants.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('format-runner-satisfied-');
const clock = useFixedClock();
const root = (name: string) => path.join(temp.path(), name);

/**
 * The first two test steps, the first of them not applying: `satisfied` is what it answers for its
 * work being already there, and `ran` notes the steps that were run.
 */
function withFirstNotApplying(params: { satisfied?: FormatStep['satisfied'] }): {
  steps: FormatStep[];
  ran: string[];
} {
  const ran: string[] = [];
  const [one, two] = testSteps();
  const steps = [one, two].flatMap((step, index) => {
    if (!step) return [];

    const counted: FormatStep = {
      ...step,
      run: async (run) => {
        ran.push(step.name);
        await step.run(run);
      },
      // A step that is satisfied is never checked: a check that said no would fail the chain.
      verify: async (files) => {
        ran.push(`${step.name}:verify`);

        return step.verify(files);
      },
    };

    if (index > 0) return [counted];

    return [
      {
        ...counted,
        applies: async () => false,
        ...(params.satisfied && { satisfied: params.satisfied }),
      },
    ];
  });

  return { steps, ran };
}

describe('a step that does not apply because its work is already done', () => {
  it('has the version moved past it with no run and no check, and the chain goes on', async () => {
    const { steps, ran } = withFirstNotApplying({ satisfied: async () => true });
    const world = await openFormatWorld({ root: root('done'), steps });
    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 2,
      steps: 2,
      current: true,
    });
    expect(ran).toEqual(['channel-added', 'channel-added:verify']);
    expect(await readFormatVersion({ folder: world.folder })).toBe(2);
    expect(await notesIn(world.folder)).toEqual(plainNotes());
    expect(Object.keys(await snapshotOf(world.folder)).filter((file) => !(file in before))).toEqual(
      expect.arrayContaining(['format.json']),
    );
  });

  it('is not asked again once the version moved, and a second run writes nothing', async () => {
    const asked: string[] = [];
    const { steps } = withFirstNotApplying({
      satisfied: async () => {
        asked.push('satisfied');

        return true;
      },
    });
    const world = await openFormatWorld({ root: root('once'), steps });

    await world.runner.makeCurrent(world.id);

    const settled = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ from: 2, steps: 0 });
    expect(await snapshotOf(world.folder)).toEqual(settled);
    expect(asked).toEqual(['satisfied']);
  });

  it('moves the version only at the version write: a failure before it leaves the file as it was, and the next run moves it', async () => {
    const { steps } = withFirstNotApplying({ satisfied: async () => true });
    const failing = await openFormatWorld({
      root: root('fails'),
      steps,
      hook: failingAt({ point: 'before_version', step: 'notes-versioned' }),
    });

    expect((await refusalOf(failing.runner.makeCurrent(failing.id))).format).toBe('upgrade_failed');
    expect(await readFormatVersion({ folder: failing.folder })).toBeUndefined();

    const restarted = await openFormatWorld({ root: root('fails'), steps, seed: false });

    expect(await restarted.runner.makeCurrent(restarted.id)).toMatchObject({ from: 0, to: 2 });
  });

  it('survives a process that dies at the version write', async () => {
    const { steps } = withFirstNotApplying({ satisfied: async () => true });
    const death = dyingAt({ point: 'before_version', step: 'notes-versioned' });
    const world = await openFormatWorld({ root: root('dies'), steps, hook: death.hook });

    void world.runner.makeCurrent(world.id);
    await death.reached;

    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();

    const restarted = await openFormatWorld({ root: root('dies'), steps, seed: false });

    expect(await restarted.runner.makeCurrent(restarted.id)).toMatchObject({ from: 0, to: 2 });
  });

  it('fails the step when the question throws, and writes nothing', async () => {
    const { steps } = withFirstNotApplying({
      satisfied: async () => {
        throw new Error('the disk failed');
      },
    });
    const world = await openFormatWorld({ root: root('throws'), steps });
    const before = await snapshotOf(world.folder);

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
    expect(await snapshotOf(world.folder)).toEqual(before);
  });
});

describe('a step that does not apply because its input is missing', () => {
  it.each([
    ['says no', async () => false],
    ['has no question', undefined],
  ])('refuses the conversation and writes nothing, when it %s', async (name, satisfied) => {
    const { steps, ran } = withFirstNotApplying({ ...(satisfied && { satisfied }) });
    const world = await openFormatWorld({ root: root(name.replaceAll(' ', '-')), steps });
    const before = await snapshotOf(world.folder);
    const refusal = await refusalOf(world.runner.makeCurrent(world.id));

    expect(refusal.format).toBe('not_current');
    expect(refusal.message).toContain('stuck at format 0: step notes-versioned cannot run for it');
    expect(refusal.message).toContain('sheavly conversations migrate');
    expect(ran).toEqual([]);
    expect(await snapshotOf(world.folder)).toEqual(before);
  });

  it('lets the conversation through, current: false, when the step is optional', async () => {
    const { steps, ran } = withFirstNotApplying({});
    const [first, ...rest] = steps;
    const world = await openFormatWorld({
      root: root('optional'),
      steps: first ? [{ ...first, optional: true }, ...rest] : [],
    });
    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 0,
      steps: 0,
      current: false,
    });
    expect(ran).toEqual([]);
    expect(await snapshotOf(world.folder)).toEqual(before);
  });

  it('is asked again at the next access, and moves on when its input is there', async () => {
    let ready = false;
    const { steps } = withFirstNotApplying({ satisfied: async () => ready });
    const world = await openFormatWorld({ root: root('later'), steps });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('not_current');

    ready = true;
    // The refusal is remembered while the files are unchanged, and nothing in them changed here.
    clock.advance(FAILED_UPGRADE_MEMORY_MS);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({
      from: 0,
      to: 2,
      current: true,
    });
  });
});

describe('a step that applies', () => {
  it('is run and checked as before, and its question about being done is never asked', async () => {
    const [one] = testSteps();
    const asked: string[] = [];
    const step: FormatStep[] = one
      ? [
          {
            ...one,
            applies: async () => true,
            satisfied: async () => {
              asked.push('satisfied');

              return true;
            },
          },
        ]
      : [];
    const world = await openFormatWorld({ root: root('applies'), steps: step });

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ from: 0, to: 1, steps: 1 });
    expect(asked).toEqual([]);
    expect(await notesIn(world.folder)).toEqual(plainNotes().map((line) => ({ ...line, v: 1 })));
  });
});
