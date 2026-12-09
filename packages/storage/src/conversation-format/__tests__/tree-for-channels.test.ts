import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TreeForChannelsStep } from '@sheavly/runtime/format-steps/tree-for-channels/tree-for-channels-step.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { collect } from '../../testing/collect.fake.js';
import { expectTreeGiven, openChannelsWorld } from '../../testing/channels-world.fake.js';
import { expectRunWritesNothing, registerStepContract } from '../../testing/step-contract.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_STEPS } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('tree-for-channels-');
const root = (name: string) => path.join(temp.path(), name);

useFixedClock();

type ChannelsWorld = Awaited<ReturnType<typeof openChannelsWorld>>;

/** The files of the world's conversation but its tree and its version file, as bytes. */
async function untouchedFiles(world: ChannelsWorld): Promise<Record<string, string>> {
  const files = await snapshotOf(world.folder);

  return Object.fromEntries(
    Object.entries(files).filter(
      ([name]) => name !== 'channels/tree.jsonl' && name !== 'format.json',
    ),
  );
}

/** A world converted, then put back as a conversation with a tree and no version file. */
async function convertedWithoutVersionFile(name: string): Promise<ChannelsWorld> {
  const world = await openChannelsWorld({ root: root(name) });

  await world.runner.makeCurrent(world.id);
  await rm(world.formatFile);
  // What the set-up reported is not what the test is about.
  world.progress.length = 0;

  return world;
}

describe('the tree for channels step, the second of the chain', () => {
  it('is step 1 to 2, after the stream to channels step', () => {
    expect(FORMAT_STEPS[1]).toBeInstanceOf(TreeForChannelsStep);
    expect(FORMAT_STEPS[1]).toMatchObject({ name: 'tree-for-channels', from: 1, to: 2 });
  });

  it('runs for channels, a stream with an entry and no tree, which has no version file and reads as version 1', async () => {
    const world = await openChannelsWorld({ root: root('run') });

    expect(await world.store.channels(world.id)).not.toContain('tree');
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    // The step after it finds the agent channels in the item form and moves the version on.
    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 1,
      to: 3,
      steps: 2,
      current: true,
    });
    expect(await world.store.channels(world.id)).toContain('tree');
  });

  it('reports one channel as its progress: none done, then the tree written of one', async () => {
    const world = await openChannelsWorld({ root: root('progress') });

    await world.runner.makeCurrent(world.id);

    expect(world.progress).toEqual([
      expect.objectContaining({ from: 1, to: 2, done: 0 }),
      expect.objectContaining({ done: 0, total: 1 }),
      expect.objectContaining({ done: 1, total: 1 }),
    ]);
  });
});

registerStepContract({
  index: 1,
  open: openChannelsWorld,
  root,
  upgraded: { from: 1, to: 3, steps: 2 },
  channel: 'a1',
  added: ['channels/tree.jsonl', 'format.json'],
});

describe('the conversations the tree step has nothing to do for', () => {
  it('reads one that has a tree as version 2 with no version file: no step runs and only the version file is written', async () => {
    const world = await convertedWithoutVersionFile('has-tree');
    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ from: 2, to: 3, steps: 1 });
    expect({ ...(await snapshotOf(world.folder)), 'format.json': '' }).toEqual({
      ...before,
      'format.json': '',
    });
    expect(world.progress).toEqual([]);
    await expectRunWritesNothing(world);
  });

  it('moves one stamped version 1 that already has its tree to 3 without running a step: only the version file is written', async () => {
    const world = await convertedWithoutVersionFile('stamped-one');

    await writeFile(world.formatFile, '{"version":1}\n');

    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 1,
      to: 3,
      steps: 2,
      current: true,
    });
    expect(world.progress).toEqual([]);
    expect(JSON.parse(await readFile(world.formatFile, 'utf8'))).toEqual({ version: 3 });
    expect({ ...(await snapshotOf(world.folder)), 'format.json': '' }).toEqual({
      ...before,
      'format.json': '',
    });
  });

  it('leaves the half form alone, channels with no tree and no stream: it reads as version 2, nothing is written and it still opens', async () => {
    const world = await openChannelsWorld({ root: root('half') });

    await rm(path.join(world.folder, 'stream.jsonl'));
    await expectRunWritesNothing(world);
    expect(await world.upgrading.channels(world.id)).not.toContain('tree');
    expect((await collect(world.upgrading.history({ id: world.id }).read())).length).toBe(4);
  });

  it('does not stamp one whose stream has no entry, however often it is asked: its input is missing', async () => {
    const world = await openChannelsWorld({ root: root('empty') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{"seq":0');

    const before = await snapshotOf(world.folder);

    for (let call = 0; call < 3; call += 1) {
      expect(await world.runner.makeCurrent(world.id)).toEqual({
        from: 1,
        to: 1,
        steps: 0,
        current: false,
      });
    }

    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(world.events).toEqual([]);
  });

  it('does not stamp one stored as version 1 that has no tree and no stream, though the version file says so', async () => {
    const world = await openChannelsWorld({ root: root('stored-empty') });

    await rm(path.join(world.folder, 'stream.jsonl'));
    await writeFile(world.formatFile, '{"version":1}\n');

    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ from: 1, current: false });
    expect(await snapshotOf(world.folder)).toEqual(before);
  });

  it('does not stamp one whose index entry is missing, and gives it its tree once the index is back', async () => {
    const world = await openChannelsWorld({ root: root('no-index') });
    const index = path.join(world.folder, 'index.json');
    const saved = await readFile(index, 'utf8');

    await rm(index);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ from: 1, current: false });
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();

    await writeFile(index, saved);
    await expectTreeGiven(world);
  });
});

describe('a conversation stored as a stream only, which goes through every step', () => {
  it('makes its tree once, in the first step: the others run nothing and write nothing of their own', async () => {
    const points: string[] = [];
    const world = await openStreamWorld({
      root: root('stream-only'),
      hook: ({ point, step }) => {
        points.push(`${step}:${point}`);
      },
    });

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 3,
      steps: 3,
      current: true,
    });
    expect(points.filter((point) => point.endsWith(':before_run'))).toEqual([
      'stream-to-channels:before_run',
    ]);
    expect(points.filter((point) => point.endsWith(':before_version'))).toEqual([
      'stream-to-channels:before_version',
      'tree-for-channels:before_version',
      'item-model-for-agent-channels:before_version',
    ]);
    expect(world.progress.every(({ from }) => from === 0)).toBe(true);
    expect(JSON.parse(await readFile(world.formatFile, 'utf8'))).toEqual({ version: 3 });
  });
});

describe('the decorated store, which gives the conversation its tree at the first access', () => {
  it('leaves everything but the tree and the version file as it was', async () => {
    const world = await openChannelsWorld({ root: root('decorated') });
    const copy = await openChannelsWorld({ root: root('copy') });

    await world.upgrading.channels(world.id);

    expect(await untouchedFiles(world)).toEqual(await untouchedFiles(copy));
  });
});
