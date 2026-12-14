import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentChannelMigration } from '@sheavly/runtime/migration/agent-channel-migration.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { collect } from '../../testing/collect.fake.js';
import { closingSpy } from '../../testing/closing-spy.fake.js';
import { openFixtureWorld } from '../../testing/channels-world.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { EVENT_FORM_FIXTURE, ITEM_STEP_UPGRADE } from '../../testing/item-world.constants.js';
import {
  breakLine,
  expectSecondRunWritesNothing,
  openItemWorld,
} from '../../testing/item-world.fake.js';
import { settledSnapshotOf } from '../../testing/settled-snapshot.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('item-model-for-agent-channels-unreadable-');
const root = (name: string) => path.join(temp.path(), name);

useFixedClock();

/** A world whose sub-agent `a2` is damaged in the middle of its log: it can no longer be read. */
async function damagedWorld(name: string) {
  const world = await openItemWorld({ root: root(name) });

  await breakLine({ world, channel: 'a2', line: 2 });

  return world;
}

describe('a conversation with an agent channel that cannot be read', () => {
  it('is not refused: the step finishes, the version is 5 and the conversation opens', async () => {
    const world = await damagedWorld('opens');
    const before = await settledSnapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toEqual(ITEM_STEP_UPGRADE);
    expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
    expect(world.events.filter(({ kind }) => kind === 'refused')).toEqual([]);

    // Every channel is as it was: it converted nothing, and only the record of what it found is new.
    const after = await settledSnapshotOf(world.folder);

    for (const [name, content] of Object.entries(before)) {
      if (name !== 'format.json') expect(after[name]).toBe(content);
    }

    expect(
      Object.keys(after)
        .filter((name) => !(name in before))
        .toSorted(),
    ).toEqual(['channels.unreadable.json', 'format.json']);
    expect(await world.upgrading.channels(world.id)).toContain('a1');
    expect(
      (await collect(world.upgrading.channel({ id: world.id, channel: 'a1' }).read())).length,
    ).toBeGreaterThan(0);
  });

  it('names the channel in the record of the old path, and the old path finds the same', async () => {
    const world = await damagedWorld('named');
    const old = await openFixtureWorld({ root: root('old'), fixture: EVENT_FORM_FIXTURE });

    await breakLine({ world: old, channel: 'a2', line: 2 });
    await world.runner.makeCurrent(world.id);

    const result = await new AgentChannelMigration({ store: old.store, id: old.id }).run();
    const record = await world.store.migrateChannels(world.id).unreadable();
    const oldRecord = await old.store.migrateChannels(old.id).unreadable();

    expect(result.migrated).toEqual([]);
    expect(record?.channels.map(({ channel }) => channel)).toEqual(['a2']);
    // The modification times are those of two copies written at different moments.
    expect(record?.channels.map(({ channel, size }) => ({ channel, size }))).toEqual(
      oldRecord?.channels.map(({ channel, size }) => ({ channel, size })),
    );
    // The readable channels linked to it are held in the earlier form with it, and are not in the record.
    expect(result.unreadable.map(({ channel }) => channel).toSorted()).toEqual([
      'a1',
      'a2',
      'a3',
      'c4',
    ]);
  });

  it('is not run again at the next access, and a second step run over it, with no version file, writes nothing', async () => {
    const world = await damagedWorld('settled');

    await world.runner.makeCurrent(world.id);
    await expectSecondRunWritesNothing(world);

    const settled = await settledSnapshotOf(world.folder);

    // The held channels are earlier-form channels the record does not name: the step is asked
    // again at a conversation stamped 2, finds nothing it can convert and stamps it again.
    await writeFile(world.formatFile, '{"version":2}\n');
    expect(await world.runner.makeCurrent(world.id)).toMatchObject({
      from: 2,
      to: FORMAT_VERSION,
      steps: 3,
    });
    expect(await settledSnapshotOf(world.folder)).toEqual(settled);
  });
});

describe('a conversation whose migration failed as a whole in the old path', () => {
  it('is given a fresh try by the step, which converts it and drops the kept failure', async () => {
    const world = await openItemWorld({ root: root('failure') });
    const migrations = world.store.migrateChannels(world.id);
    const sizes = (await migrations.statChannels()).filter(({ channel }) => channel !== 'tree');

    await migrations.noteUnreadable({
      revision: 1,
      channels: [],
      failure: { reason: 'quota', sizes: sizes.filter(({ channel }) => channel !== 'usage') },
    });

    // The old path would try nothing for this conversation.
    const skipped = await openFixtureWorld({ root: root('skipped'), fixture: EVENT_FORM_FIXTURE });
    const skippedMigrations = skipped.store.migrateChannels(skipped.id);
    const skippedSizes = (await skippedMigrations.statChannels()).filter(
      ({ channel }) => channel !== 'tree' && channel !== 'usage',
    );

    await skippedMigrations.noteUnreadable({
      revision: 1,
      channels: [],
      failure: { reason: 'quota', sizes: skippedSizes },
    });
    expect(
      (await new AgentChannelMigration({ store: skipped.store, id: skipped.id }).run())
        .skippedAfterFailure,
    ).toBe(true);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({
      from: 2,
      to: FORMAT_VERSION,
      current: true,
    });
    expect(await world.store.channels(world.id)).toContain('a1');
    expect((await migrations.originals()).toSorted()).toEqual(['a1', 'a2', 'a3', 'c4']);
    expect((await migrations.unreadable())?.failure).toBeUndefined();
  });
});

describe('a conversation the chain stops for before the item model step', () => {
  it('is refused with its agent channels in the earlier form, which the channel migration itself would still convert', async () => {
    const world = await openItemWorld({ root: root('stuck') });

    // Channels and no tree, and a stream with no entry to build one from: step 1 to 2 has no input.
    await rm(path.join(world.folder, 'channels', 'tree.jsonl'));
    await writeFile(path.join(world.folder, 'stream.jsonl'), '{"seq":0');

    const before = await settledSnapshotOf(world.folder);

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('not_current');
    expect(await settledSnapshotOf(world.folder)).toEqual(before);

    const result = await new AgentChannelMigration({ store: world.store, id: world.id }).run();

    expect(result.migrated.toSorted()).toEqual(['a1', 'a2', 'a3']);
  });
});

describe('the cost of asking the step about a conversation that is already in the item form', () => {
  it('is one listing and the first entry of each channel but the tree and the usage, each reader closed', async () => {
    const world = await openItemWorld({ root: root('cost') });

    await world.runner.makeCurrent(world.id);

    const step = FORMAT_STEPS[2];
    const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });
    const opened: string[] = [];
    let closed = 0;

    expect(
      await step?.applies?.({
        ...files,
        readChannel: (channel) => {
          opened.push(channel);

          return closingSpy(files.readChannel(channel), () => {
            closed += 1;
          });
        },
      }),
    ).toBe(false);
    expect(opened.toSorted()).toEqual(['a1', 'a2', 'a3', 'c4']);
    expect(closed).toBe(opened.length);
  });
});
