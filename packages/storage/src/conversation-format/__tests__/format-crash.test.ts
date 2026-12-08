import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { dyingAt, failingAt, heldWrite } from '../../testing/failing-step.fake.js';
import { addedChannel, notesFile, testSteps } from '../../testing/format-steps.fake.js';
import { notesIn, openFormatWorld, refusalOf } from '../../testing/format-world.fake.js';
import { filesOf } from '../../testing/channel-migration.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import type { FormatPoint } from '../format-upgrade.types.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('format-crash-');
const NOTES = notesFile();
const ADDED_CHANNEL = addedChannel();
const crashed = () => path.join(temp.path(), 'crashed');

type Stage = 'plain' | 'versioned' | 'done';

/** What is on disk when a process died at a point: the version file, and how far the data is. */
type Point = {
  at: { point: FormatPoint; step: string };
  /** The version the file says, `undefined` for no file. */
  version: number | undefined;
  /** The form `notes.jsonl` is in, and whether the added channel is there. */
  notes: Stage;
  channel: boolean;
};

/** Every point a process can die at in the three test steps, and what it leaves behind. */
const CRASH_POINTS: Record<string, Point> = {
  'before the first step runs': {
    at: { point: 'before_run', step: 'notes-versioned' },
    version: undefined,
    notes: 'plain',
    channel: false,
  },
  'after the first step rewrote its file, before its check': {
    at: { point: 'before_verify', step: 'notes-versioned' },
    version: undefined,
    notes: 'versioned',
    channel: false,
  },
  'before the version moves to 1': {
    at: { point: 'before_version', step: 'notes-versioned' },
    version: undefined,
    notes: 'versioned',
    channel: false,
  },
  'just after the version moved to 1': {
    at: { point: 'after_version', step: 'notes-versioned' },
    version: 1,
    notes: 'versioned',
    channel: false,
  },
  'before the second step runs': {
    at: { point: 'before_run', step: 'channel-added' },
    version: 1,
    notes: 'versioned',
    channel: false,
  },
  'after the second step added its channel, before the version moves to 2': {
    at: { point: 'before_version', step: 'channel-added' },
    version: 1,
    notes: 'versioned',
    channel: true,
  },
  'just after the version moved to 2': {
    at: { point: 'after_version', step: 'channel-added' },
    version: 2,
    notes: 'versioned',
    channel: true,
  },
  'after the third step rewrote its file, before the version moves to 3': {
    at: { point: 'before_version', step: 'notes-done' },
    version: 2,
    notes: 'done',
    channel: true,
  },
};

/** The state a conversation ends in when nothing goes wrong: the one every redo must reach. */
async function cleanState() {
  const clean = await openFormatWorld({
    root: path.join(temp.path(), 'clean'),
    steps: testSteps(),
  });

  await clean.runner.makeCurrent(clean.id);

  return snapshotOf(clean.folder);
}

async function stageOf(folder: string): Promise<Stage> {
  const lines = await notesIn(folder);

  if (lines.every((line) => typeof line === 'object' && line !== null && 'done' in line)) {
    return 'done';
  }

  return lines.every((line) => typeof line === 'object' && line !== null && 'v' in line)
    ? 'versioned'
    : 'plain';
}

/** The version the data is in: what the files are, whatever the version file says. */
function dataVersionOf(state: { notes: Stage; channel: boolean }): number {
  if (state.notes === 'done') return 3;

  if (state.channel) return 2;

  return state.notes === 'versioned' ? 1 : 0;
}

/** Restarts the process and expects it to end where a run that is not cut short does. */
async function redoToCleanState(): Promise<void> {
  const restarted = await openFormatWorld({
    root: crashed(),
    steps: testSteps(),
    seed: false,
  });

  await restarted.runner.makeCurrent(restarted.id);

  expect(await snapshotOf(restarted.folder)).toEqual(await cleanState());
  expect(await readFormatVersion({ folder: restarted.folder })).toBe(3);

  // A second run writes nothing.
  const settled = await snapshotOf(restarted.folder);

  await restarted.runner.makeCurrent(restarted.id);

  expect(await snapshotOf(restarted.folder)).toEqual(settled);
}

describe('an upgrade that is cut short', () => {
  it.each(Object.entries(CRASH_POINTS))(
    'is redone to the same end after a process dies %s, and the version was never ahead of the data',
    async (_name, point) => {
      const death = dyingAt(point.at);
      const world = await openFormatWorld({
        root: crashed(),
        steps: testSteps(),
        hook: death.hook,
      });

      void world.runner.makeCurrent(world.id);
      await death.reached;

      const version = await readFormatVersion({ folder: world.folder });
      const state = {
        notes: await stageOf(world.folder),
        channel: (await world.store.channels(world.id)).includes(ADDED_CHANNEL),
      };

      expect(version).toBe(point.version);
      expect(state).toEqual({ notes: point.notes, channel: point.channel });
      expect(version ?? 0).toBeLessThanOrEqual(dataVersionOf(state));

      await redoToCleanState();
    },
  );

  it('is redone after a process dies while the first step writes its new file, which leaves the old file whole', async () => {
    const write = heldWrite();
    const world = await openFormatWorld({
      root: crashed(),
      steps: testSteps({
        midWrite: async () => {
          await write.hold();
          throw new Error('process ended');
        },
      }),
    });
    const running = refusalOf(world.runner.makeCurrent(world.id));

    await write.reached;

    expect(await filesOf(world.folder)).toEqual(
      ['index.json', `${NOTES}.replace`, NOTES].toSorted(),
    );
    expect(await stageOf(world.folder)).toBe('plain');
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();

    // The test ends the held write so no file handle is left to the garbage collector, then puts
    // back what a real crash leaves: the half written file beside the whole old one.
    write.release();
    await running;
    await writeFile(path.join(world.folder, `${NOTES}.replace`), '{"text":"one","v":1}\n{"te');

    await redoToCleanState();
  });
});

describe('an upgrade that fails', () => {
  it.each(Object.entries(CRASH_POINTS))(
    'is refused as failed, leaves the data and the version as a crash does, and is redone: %s',
    async (_name, point) => {
      const world = await openFormatWorld({
        root: crashed(),
        steps: testSteps(),
        hook: failingAt(point.at),
      });

      expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
      expect(await readFormatVersion({ folder: world.folder })).toBe(point.version);
      expect(await stageOf(world.folder)).toBe(point.notes);

      await redoToCleanState();
    },
  );

  it('removes the half written file of a step that fails while writing it, and leaves the old one', async () => {
    const world = await openFormatWorld({
      root: crashed(),
      steps: testSteps({
        midWrite: () => {
          throw new Error('disk failed');
        },
      }),
    });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('upgrade_failed');
    expect(await filesOf(world.folder)).toEqual(['index.json', NOTES].toSorted());
    expect(await stageOf(world.folder)).toBe('plain');

    await redoToCleanState();
  });
});
