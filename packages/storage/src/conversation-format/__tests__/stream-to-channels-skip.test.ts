import { readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { countedSteps } from '../../testing/format-steps.fake.js';
import { openFormatWorld } from '../../testing/format-world.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('stream-to-channels-skip-');
const root = (name: string) => path.join(temp.path(), name);
const SKIPPED = { from: 0, to: 0, steps: 0, current: false };

describe('a conversation the stream step has nothing to do for yet', () => {
  it.each([
    ['no index entry', async (index: string) => rm(index)],
    ['an index that cannot be read', async (index: string) => writeFile(index, '{not json')],
  ])('with %s is not stamped, and is converted once the index is back', async (name, spoil) => {
    const world = await openStreamWorld({ root: root(name.replaceAll(' ', '-')) });

    await spoil(path.join(world.folder, 'index.json'));

    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toEqual(SKIPPED);
    expect(await world.upgrading.channels(world.id)).toEqual([]);
    expect(await world.upgrading.channels(world.id)).toEqual([]);
    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect(world.events).toEqual([]);

    await world.store.writeIndex(indexOf(world.id, 1));

    // Opened while the stream step had nothing to do: the history step, which rewrites a log a
    // writer may hold, is not asked in this process, so the version is the one before it.
    expect(await world.upgrading.channels(world.id)).toContain('tree');
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
    expect(world.events.filter(({ kind }) => kind === 'upgraded')).toHaveLength(1);
  });

  it('with a stream of no entry is not stamped and nothing is told, however often it is asked for', async () => {
    const world = await openStreamWorld({ root: root('empty') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{"seq":0');

    for (let call = 0; call < 3; call += 1) {
      expect(await world.runner.makeCurrent(world.id)).toEqual(SKIPPED);
    }

    expect(await world.upgrading.channels(world.id)).toEqual([]);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect((await readdir(world.folder)).filter((name) => name.startsWith('channels'))).toEqual([]);
    expect(world.events).toEqual([]);
  });

  it('is asked again at each access: it is not remembered as current', async () => {
    const world = await openStreamWorld({ root: root('again') });

    await rm(path.join(world.folder, 'index.json'));
    await world.upgrading.channels(world.id);
    await world.store.writeIndex(indexOf(world.id, 1));

    expect(await world.upgrading.channels(world.id)).toContain('tree');
  });
});

describe('a step that says it has nothing to do', () => {
  it('is not run, writes nothing, and stops the chain there', async () => {
    const { steps, ran } = countedSteps();
    const [firstStep, ...rest] = steps;
    const idle = firstStep ? [{ ...firstStep, applies: async () => false }, ...rest] : [];
    const world = await openFormatWorld({ root: root('idle'), steps: idle });
    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toEqual(SKIPPED);
    expect(ran).toEqual([]);
    expect(await snapshotOf(world.folder)).toEqual(before);
  });
});
