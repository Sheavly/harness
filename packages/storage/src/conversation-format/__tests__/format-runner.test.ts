import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { failingAt, failingBeforeSecondStep } from '../../testing/failing-step.fake.js';
import {
  addedChannel,
  countedSteps,
  notesFile,
  testSteps,
} from '../../testing/format-steps.fake.js';
import {
  notesIn,
  openFormatWorld,
  plainNotes,
  plantVersionFile,
  refusalOf,
} from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FormatRunner } from '../format-runner.service.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('format-runner-');
const NOTES = notesFile();
const ADDED_CHANNEL = addedChannel();

describe('a runner with no steps', () => {
  it('finds every conversation current and writes nothing, not even a version file', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: [] });
    const before = await snapshotOf(temp.path());

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 0,
      steps: 0,
      current: true,
    });
    expect(await snapshotOf(temp.path())).toEqual(before);
  });

  it('makes no folder for a conversation that is not there', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: [], seed: false });

    await world.runner.makeCurrent(world.id);

    expect(await snapshotOf(temp.path())).toEqual({});
  });
});

describe('a runner with steps', () => {
  it('applies them in order and leaves the conversation at the last version', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 3,
      steps: 3,
      current: true,
    });
    expect(ran).toEqual(['notes-versioned', 'channel-added', 'notes-done']);
    expect(await notesIn(world.folder)).toEqual(
      plainNotes().map((line) => ({ ...line, v: 1, done: true })),
    );
    expect(await world.store.channels(world.id)).toEqual([ADDED_CHANNEL]);
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });

  it('moves the version only after a step has run and been checked, one step at a time', async () => {
    const seen: string[] = [];
    const folder = { current: '' };
    const world = await openFormatWorld({
      root: temp.path(),
      steps: testSteps(),
      hook: async ({ point, step }) => {
        const version = await readFormatVersion({ folder: folder.current });

        seen.push(`${point} ${step} at ${String(version)}`);
      },
    });

    folder.current = world.folder;
    await world.runner.makeCurrent(world.id);

    expect(seen).toEqual([
      'before_run notes-versioned at undefined',
      'before_verify notes-versioned at undefined',
      'before_version notes-versioned at undefined',
      'after_version notes-versioned at 1',
      'before_run channel-added at 1',
      'before_verify channel-added at 1',
      'before_version channel-added at 1',
      'after_version channel-added at 2',
      'before_run notes-done at 2',
      'before_verify notes-done at 2',
      'before_version notes-done at 2',
      'after_version notes-done at 3',
    ]);
  });

  it('reports counts as it goes: the step, and the work it says is done', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await world.runner.makeCurrent(world.id);

    const { id } = world;

    expect(world.progress).toEqual([
      { id, from: 0, to: 1, done: 0 },
      { id, from: 1, to: 2, done: 0 },
      { id, from: 1, to: 2, done: 1 },
      { id, from: 2, to: 3, done: 0 },
    ]);
  });

  it('writes nothing on a second run, and runs no step', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });

    await world.runner.makeCurrent(world.id);
    ran.length = 0;

    const before = await snapshotOf(temp.path());

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 3,
      to: 3,
      steps: 0,
      current: true,
    });
    expect(ran).toEqual([]);
    expect(await snapshotOf(temp.path())).toEqual(before);
  });

  it('goes on from the version the file says, running only the steps after it', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });

    await writeFile(world.formatFile, '{"version":2}');
    await writeFile(path.join(world.folder, NOTES), `${JSON.stringify({ text: 'one', v: 1 })}\n`);

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 2,
      to: 3,
      steps: 1,
      current: true,
    });
    expect(ran).toEqual(['notes-done']);
    expect(await notesIn(world.folder)).toEqual([{ text: 'one', v: 1, done: true }]);
  });

  it('judges a conversation with no version file by the detector, and runs only the steps after that form', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });
    const runner = new FormatRunner({
      store: world.store,
      conversations: world.conversations,
      steps,
      rules: [{ version: 2, matches: ({ names }) => names.has(NOTES) }],
    });

    await writeFile(path.join(world.folder, NOTES), `${JSON.stringify({ text: 'one', v: 1 })}\n`);

    expect(await runner.makeCurrent(world.id)).toEqual({
      from: 2,
      to: 3,
      steps: 1,
      current: true,
    });
    expect(ran).toEqual(['notes-done']);
  });

  it('refuses a chain with a gap when it is made', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: [] });
    const [firstStep, , thirdStep] = testSteps();
    const gap = [firstStep, thirdStep].filter((step) => step !== undefined);

    expect(
      () =>
        new FormatRunner({ store: world.store, conversations: world.conversations, steps: gap }),
    ).toThrow(/not a chain/);
  });
});

describe('a conversation the runner refuses', () => {
  it('is left byte for byte as it was when its version is newer than the steps lead to', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });
    const planted = await plantVersionFile({ world, text: '{"version":9}' });
    const refusal = await refusalOf(world.runner.makeCurrent(world.id));

    expect(refusal.format).toBe('newer_version');
    expect(refusal.message).toContain('format 9');
    expect(ran).toEqual([]);
    expect(await snapshotOf(temp.path())).toEqual(planted);
  });

  it('says why in one line that holds no path and nothing stored', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await writeFile(world.formatFile, '{"version":9}');

    const { message } = await refusalOf(world.runner.makeCurrent(world.id));

    expect(message).not.toContain('\n');
    expect(message).not.toContain(temp.path());
    expect(message).toContain(world.id);
  });

  it.each([
    ['garbage', 'not json at all, with a secret in it'],
    ['an empty file', ''],
    ['a version that is not a whole number', '{"version":1.5}'],
    ['more than a version', '{"version":1,"secret":"x"}'],
  ])('refuses %s as an unreadable version file, touching nothing', async (_name, text) => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });
    const planted = await plantVersionFile({ world, text });
    const refusal = await refusalOf(world.runner.makeCurrent(world.id));

    expect(refusal.format).toBe('unreadable_version_file');
    expect(refusal.message).not.toContain(temp.path());
    expect(refusal.message).not.toContain('secret');
    expect(ran).toEqual([]);
    expect(await snapshotOf(temp.path())).toEqual(planted);
  });

  it('stays at the version it had when a step fails, and the next run goes on', async () => {
    const world = await openFormatWorld({
      root: temp.path(),
      steps: testSteps(),
      hook: failingBeforeSecondStep(),
    });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);

    const restarted = await openFormatWorld({ root: temp.path(), steps: testSteps(), seed: false });

    expect(await restarted.runner.makeCurrent(world.id)).toEqual({
      from: 1,
      to: 3,
      steps: 2,
      current: true,
    });
  });

  it('does not move the version for a step whose result fails its own check', async () => {
    const [firstStep, ...rest] = testSteps();
    const unchecked = firstStep ? [{ ...firstStep, verify: async () => false }, ...rest] : [];
    const world = await openFormatWorld({ root: temp.path(), steps: unchecked });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('step_check_failed');
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
  });

  it('never puts the cause of a failure in the message, and keeps it as the cause', async () => {
    const world = await openFormatWorld({
      root: temp.path(),
      steps: testSteps(),
      hook: failingAt({ point: 'before_run' }),
    });
    const refusal = await refusalOf(world.runner.makeCurrent(world.id));

    expect(refusal.message).not.toContain('disk failed');
    expect(refusal.cause).toMatchObject({ message: 'disk failed' });
  });
});
