import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { openChannelsWorld } from '../../testing/channels-world.fake.js';
import {
  expectListedReadAndDeleted,
  refusalOf,
  refusedOften,
} from '../../testing/format-world.fake.js';
import { openIndexWorld } from '../../testing/index-world.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('format-refusal-');
const root = (name: string) => path.join(temp.path(), name);

/** What is asked of a refused conversation: the refusal, once in the log, the version file and every file as they were. */
async function expectRefusedAsStuck(params: {
  world: Awaited<ReturnType<typeof openStreamWorld>>;
  at: number;
  step: string;
}): Promise<void> {
  const { world, at, step } = params;
  const before = await snapshotOf(world.folder);
  const refusal = await refusedOften({ world });

  expect(refusal.message).toContain(
    `stuck at format ${String(at)}: step ${step} cannot run for it`,
  );
  expect(refusal.message).toContain('earlier steps may already have run');
  expect(refusal.message).toContain('sheavly conversations migrate');
  expect(refusal.message).not.toContain(world.folder);
  expect(await snapshotOf(world.folder)).toEqual(before);
  expect(world.events.filter(({ kind }) => kind === 'refused')).toEqual([
    { kind: 'refused', id: world.id, reason: 'not_current' },
  ]);
}

describe('a conversation the chain cannot take', () => {
  it('is refused when its stream starts with a line that is not an entry: the step cannot read it', async () => {
    const world = await openStreamWorld({ root: root('braces') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{}\n');

    const before = await snapshotOf(world.folder);

    for (let call = 0; call < 3; call += 1) {
      expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    }

    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(world.events.filter(({ kind }) => kind === 'refused')).toHaveLength(1);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
  });

  it('is refused as not current when its stream has only a line cut off', async () => {
    const world = await openStreamWorld({ root: root('cut') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{"seq":0');

    await expectRefusedAsStuck({ world, at: 0, step: 'stream-to-channels' });
  });

  it('is refused when its stream is empty beside channels and no tree', async () => {
    const world = await openChannelsWorld({ root: root('empty') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '');

    await expectRefusedAsStuck({ world, at: 1, step: 'tree-for-channels' });
  });

  it('is listed, read and deleted all the same', async () => {
    const world = await openStreamWorld({ root: root('kept') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{}\n');
    await refusalOf(world.upgrading.channels(world.id));
    await expectListedReadAndDeleted(world);
  });
});

describe('a conversation only an optional step cannot take', () => {
  it.each([
    ['an index in no known shape', '{"id":"x","nothing":"known"}\n'],
    ['an index that is not JSON', '{not json'],
  ])('is not refused with %s: it opens at version 3', async (name, index) => {
    const world = await openIndexWorld({ root: root(name.replaceAll(' ', '-')), index });

    expect(await world.upgrading.channels(world.id)).toContain('main');
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
    expect(world.events.filter(({ kind }) => kind === 'refused')).toEqual([]);
  });

  it('is not refused with no index at all', async () => {
    const world = await openIndexWorld({ root: root('none') });

    await rm(path.join(world.folder, 'index.json'));

    expect(await world.upgrading.channels(world.id)).toContain('main');
    expect(world.events.filter(({ kind }) => kind === 'refused')).toEqual([]);
  });
});
