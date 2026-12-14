import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { dieAt } from '../../testing/channel-migration.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { ITEM_STEP_UPGRADE } from '../../testing/item-world.constants.js';
import { breakLine, openItemWorld, removeChannels } from '../../testing/item-world.fake.js';
import { settledSnapshotOf } from '../../testing/settled-snapshot.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('item-model-for-agent-channels-cases-');
const root = (name: string) => path.join(temp.path(), name);

useFixedClock();

type ItemWorld = Awaited<ReturnType<typeof openItemWorld>>;

/** The step under test, and what it answers for a world's conversation: the two questions of the chain. */
async function asked(world: ItemWorld): Promise<{ applies: boolean; satisfied: boolean }> {
  const step: FormatStep | undefined = FORMAT_STEPS[2];
  const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });

  return {
    applies: (await step?.applies?.(files)) === true,
    satisfied: (await step?.satisfied?.(files)) === true,
  };
}

/** A world converted by the chain and put back as a conversation with a tree and no version file. */
async function convertedWithoutVersionFile(name: string): Promise<ItemWorld> {
  const world = await openItemWorld({ root: root(name) });

  await world.runner.makeCurrent(world.id);
  await rm(world.formatFile);
  world.progress.length = 0;

  return world;
}

describe('a conversation the item model step has nothing to convert for', () => {
  it('has agent channels all in the item form: it is satisfied, and only the version file is written, with no run', async () => {
    const world = await convertedWithoutVersionFile('all-item');

    expect(await asked(world)).toEqual({ applies: false, satisfied: true });

    const before = await settledSnapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toEqual(ITEM_STEP_UPGRADE);
    expect(world.progress).toEqual([]);
    expect({ ...(await settledSnapshotOf(world.folder)), 'format.json': '' }).toEqual({
      ...before,
      'format.json': '',
    });
    expect(JSON.parse(await readFile(world.formatFile, 'utf8'))).toEqual({
      version: FORMAT_VERSION,
    });
  });

  it.each([
    ['has no agent channel at all', ['a1', 'a2', 'a3', 'c4'], undefined],
    [
      'has only a channel whose first entry cannot be read: that is not a reason to refuse',
      ['a2', 'a3', 'c4'],
      'a1',
    ],
  ])('%s: it is satisfied and stamped', async (_name, removed, damaged) => {
    const world = await openItemWorld({ root: root('nothing') });

    await removeChannels({ world, names: removed });

    if (damaged) await breakLine({ world, channel: damaged, line: 0 });

    expect(await asked(world)).toEqual({ applies: false, satisfied: true });
    expect(await world.runner.makeCurrent(world.id)).toEqual(ITEM_STEP_UPGRADE);
    expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
  });

  it('has no tree: its input is missing, so it is refused and not stamped however often it is asked', async () => {
    const world = await openItemWorld({ root: root('no-tree') });

    await rm(path.join(world.folder, 'channels', 'tree.jsonl'));
    await writeFile(world.formatFile, '{"version":2}\n');

    const before = await settledSnapshotOf(world.folder);

    expect(await asked(world)).toEqual({ applies: false, satisfied: false });

    for (let call = 0; call < 3; call += 1) {
      const refusal = await refusalOf(world.runner.makeCurrent(world.id));

      expect(refusal.format).toBe('not_current');
      expect(refusal.message).toContain('stuck at format 2: step item-model-for-agent-channels');
    }

    expect(await settledSnapshotOf(world.folder)).toEqual(before);
  });

  it('has the record of unreadable channels name the only earlier-form channel: nothing is run, and it is stamped', async () => {
    const world = await openItemWorld({ root: root('named') });

    await removeChannels({ world, names: ['a1', 'a3', 'c4'] });
    await breakLine({ world, channel: 'a2', line: 2 });
    await world.runner.makeCurrent(world.id);
    await rm(world.formatFile);
    world.progress.length = 0;

    expect(await readFile(path.join(world.folder, 'channels.unreadable.json'), 'utf8')).toContain(
      'a2',
    );
    expect(await asked(world)).toEqual({ applies: false, satisfied: true });
    expect(await world.runner.makeCurrent(world.id)).toEqual(ITEM_STEP_UPGRADE);
    expect(world.progress).toEqual([]);
  });
});

describe('a conversation the item model step has something to do for', () => {
  it('has a tree and agent channels in the earlier form', async () => {
    const world = await openItemWorld({ root: root('some') });

    expect(await asked(world)).toMatchObject({ applies: true });
  });

  it('has the marker of a cut-short replacement, though every channel already starts in the item form', async () => {
    const death = dieAt({ step: 'remove_marker' });
    const dying = await openItemWorld({ root: root('marker'), step: death.step });

    void dying.runner.makeCurrent(dying.id);
    await death.reached;

    const restarted = await openItemWorld({ root: root('marker'), seed: false });

    expect(await readFile(path.join(restarted.folder, 'channels.migrating.json'), 'utf8')).not.toBe(
      '',
    );
    expect(await asked(restarted)).toMatchObject({ applies: true });
  });

  it('is asked at a version 2 stamp as it is at no stamp, and not at the latest stamp', async () => {
    const stamped = await openItemWorld({ root: root('stamped-two') });

    await writeFile(stamped.formatFile, '{"version":2}\n');
    expect(await stamped.runner.makeCurrent(stamped.id)).toMatchObject({
      from: 2,
      to: FORMAT_VERSION,
    });

    const current = await openItemWorld({ root: root('stamped-latest') });

    await writeFile(current.formatFile, `{"version":${String(FORMAT_VERSION)}}\n`);

    const before = await settledSnapshotOf(current.folder);

    expect(await current.runner.makeCurrent(current.id)).toMatchObject({
      from: FORMAT_VERSION,
      steps: 0,
    });
    expect(await settledSnapshotOf(current.folder)).toEqual(before);
  });
});
