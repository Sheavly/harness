import { readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { countedSteps } from '../../testing/format-steps.fake.js';
import {
  expectListedReadAndDeleted,
  openFormatWorld,
  refusalOf,
  refusedOften,
} from '../../testing/format-world.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('stream-to-channels-skip-');
const root = (name: string) => path.join(temp.path(), name);

/** The one refusal told of a conversation the stream step has no input for, however often it is asked. */
async function refusedForStreamStep(
  world: Awaited<ReturnType<typeof openStreamWorld>>,
): Promise<void> {
  const refusal = await refusedOften({ world });

  expect(refusal.message).toContain('stuck at format 0: step stream-to-channels cannot run for it');
}

describe('a conversation the stream step has no input for', () => {
  it.each([
    ['no index entry', async (index: string) => rm(index)],
    ['an index that cannot be read', async (index: string) => writeFile(index, '{not json')],
  ])(
    'with %s is refused, not stamped, and converted once the index is back',
    async (name, spoil) => {
      const world = await openStreamWorld({ root: root(name.replaceAll(' ', '-')) });

      await spoil(path.join(world.folder, 'index.json'));

      const before = await snapshotOf(world.folder);

      await refusedForStreamStep(world);
      expect(await snapshotOf(world.folder)).toEqual(before);
      expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();

      await world.store.writeIndex(indexOf(world.id, 1));

      // No writer was ever let through, so the whole chain runs once the input is there.
      expect(await world.upgrading.channels(world.id)).toContain('tree');
      expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
      expect(world.events.filter(({ kind }) => kind === 'upgraded')).toHaveLength(1);
    },
  );

  it('with a stream whose only line is cut off is refused and nothing is written', async () => {
    const world = await openStreamWorld({ root: root('empty') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{"seq":0');

    await refusedForStreamStep(world);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect((await readdir(world.folder)).filter((name) => name.startsWith('channels'))).toEqual([]);
  });

  it('is deleted all the same', async () => {
    const world = await openStreamWorld({ root: root('deleted') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{"seq":0');
    await refusalOf(world.upgrading.channels(world.id));
    await expectListedReadAndDeleted(world);
  });
});

describe('a step that says it has nothing to do', () => {
  it('is not run, writes nothing, and refuses the conversation', async () => {
    const { steps, ran } = countedSteps();
    const [firstStep, ...rest] = steps;
    const idle = firstStep ? [{ ...firstStep, applies: async () => false }, ...rest] : [];
    const world = await openFormatWorld({ root: root('idle'), steps: idle });
    const before = await snapshotOf(world.folder);

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('not_current');
    expect(ran).toEqual([]);
    expect(await snapshotOf(world.folder)).toEqual(before);
  });
});
