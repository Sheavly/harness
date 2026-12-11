import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ItemModelForAgentChannelsStep } from '@sheavly/runtime/format-steps/item-model-for-agent-channels/item-model-for-agent-channels-step.service';
import { AgentChannelMigration } from '@sheavly/runtime/migration/agent-channel-migration.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { channelShapeOf, entryKindCounts } from '@sheavly/testing/store/channel-shape.fake';
import { filesOf } from '../../testing/channel-migration.fake.js';
import { openFixtureWorld } from '../../testing/channels-world.fake.js';
import { listFixtures } from '../../testing/format-fixture.fake.js';
import { EVENT_FORM_FIXTURE, ITEM_STEP_UPGRADE } from '../../testing/item-world.constants.js';
import { expectSecondRunWritesNothing, openItemWorld } from '../../testing/item-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('item-model-for-agent-channels-');
const root = (name: string) => path.join(temp.path(), name);

useFixedClock();

/** The bytes of the fixture's own file `name`: what the originals must be byte for byte. */
async function fixtureFile(name: string): Promise<string> {
  const fixture = listFixtures().find(
    ({ version, name: found }) =>
      version === EVENT_FORM_FIXTURE.version && found === EVENT_FORM_FIXTURE.name,
  );

  if (!fixture) throw new Error('the fixture is not there');

  return readFile(path.join(fixture.folder, name), 'utf8');
}

describe('the item model for agent channels step, the third of the chain', () => {
  it('is step 2 to 3, after the tree step', () => {
    expect(FORMAT_STEPS[2]).toBeInstanceOf(ItemModelForAgentChannelsStep);
    expect(FORMAT_STEPS[2]).toMatchObject({
      name: 'item-model-for-agent-channels',
      from: 2,
      to: 3,
    });
  });

  it('converts the agent channels of a conversation with a tree, which has no version file and reads as version 2', async () => {
    const world = await openItemWorld({ root: root('run') });

    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect(await world.runner.makeCurrent(world.id)).toEqual(ITEM_STEP_UPGRADE);
    expect(JSON.parse(await readFile(world.formatFile, 'utf8'))).toEqual({
      version: FORMAT_VERSION,
    });

    const shape = await channelShapeOf({ store: world.store, id: world.id });

    // The three agents are converted; the tree and the usage are not touched, and the command only has its position moved.
    expect(entryKindCounts(shape).map((counts) => counts.item ?? 0)).toEqual([0, 7, 2, 1, 0, 0]);
  });

  it('keeps the originals of the channels it changed, the three agents and the command that names a position of one, byte for byte, and no other', async () => {
    const world = await openItemWorld({ root: root('originals') });

    await world.runner.makeCurrent(world.id);

    const kept = path.join(world.folder, 'channels.before-items');

    expect((await readdir(kept)).toSorted()).toEqual([
      'a1.jsonl',
      'a2.jsonl',
      'a3.jsonl',
      'c4.jsonl',
    ]);

    for (const channel of ['a1', 'a2', 'a3', 'c4']) {
      expect(await readFile(path.join(kept, `${channel}.jsonl`), 'utf8')).toBe(
        await fixtureFile(`channels/${channel}.jsonl`),
      );
    }

    for (const channel of ['tree', 'usage']) {
      expect(await readFile(path.join(world.folder, 'channels', `${channel}.jsonl`), 'utf8')).toBe(
        await fixtureFile(`channels/${channel}.jsonl`),
      );
    }
  });

  it('leaves no marker, staging file or temporary file, and a second run writes nothing', async () => {
    const world = await openItemWorld({ root: root('again') });

    await world.runner.makeCurrent(world.id);

    expect(
      (await filesOf(world.folder)).filter((name) => /(\.replace|\.migrating\.json)/.test(name)),
    ).toEqual([]);

    await expectSecondRunWritesNothing(world);
  });

  it('reports the channels it converted as its progress: none done, then three of three', async () => {
    const world = await openItemWorld({ root: root('progress') });

    await world.runner.makeCurrent(world.id);

    expect(world.progress).toEqual([
      expect.objectContaining({ from: 2, to: 3, done: 0 }),
      expect.objectContaining({ from: 2, to: 3, done: 3, total: 3 }),
    ]);
  });

  it('is run by the decorated store at the first access, and told as one upgrade from 2 to 5', async () => {
    const world = await openItemWorld({ root: root('decorated') });

    expect(await world.upgrading.channels(world.id)).toContain('a1');
    expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
    expect(world.events.filter(({ kind }) => kind === 'upgraded')).toMatchObject([
      { from: 2, to: FORMAT_VERSION, steps: 3 },
    ]);
  });
});

describe('the chain and the old path, on the same conversation', () => {
  it('give the same channels: the same names, entry kinds and counts and item content, and the same originals', async () => {
    const chain = await openItemWorld({ root: root('chain') });
    const old = await openFixtureWorld({ root: root('old'), fixture: EVENT_FORM_FIXTURE });

    await chain.runner.makeCurrent(chain.id);

    const result = await new AgentChannelMigration({ store: old.store, id: old.id }).run();

    expect(result.migrated.toSorted()).toEqual(['a1', 'a2', 'a3']);

    const chained = await channelShapeOf({ store: chain.store, id: chain.id });
    const before = await channelShapeOf({ store: old.store, id: old.id });

    expect(chained).toEqual(before);
    expect(entryKindCounts(chained)).toEqual(entryKindCounts(before));

    const kept = (folder: string) => readdir(path.join(folder, 'channels.before-items'));

    expect((await kept(chain.folder)).toSorted()).toEqual((await kept(old.folder)).toSorted());

    for (const name of await kept(old.folder)) {
      expect(await readFile(path.join(chain.folder, 'channels.before-items', name), 'utf8')).toBe(
        await readFile(path.join(old.folder, 'channels.before-items', name), 'utf8'),
      );
    }
  });
});
