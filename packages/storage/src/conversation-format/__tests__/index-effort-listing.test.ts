import { describe, expect, it } from 'vitest';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { indexTextOf, openIndexWorld } from '../../testing/index-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';

const temp = useTempFolder('index-effort-listing-');

/** The record the tolerant reader gives for the fixture's old index, written by hand from its file. */
const LISTED = {
  id: '00000000-0000-4000-8000-0000000000a1',
  title: 'Old index chat',
  titleSource: 'prompt',
  modelId: '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31',
  effort: 'high',
  workspace: '/work/old',
  profile: '9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b98',
  status: 'closed',
  startedAt: 1100,
  updatedAt: 2300,
};

describe('the listing and the lookup of a conversation with an old index', () => {
  it('give the record the tolerant reader gives, through the decorated store, without the chain', async () => {
    const world = await openIndexWorld({ root: temp.path() });

    expect(await world.upgrading.list()).toEqual([LISTED]);
    expect(await world.upgrading.get(world.id)).toEqual(LISTED);
    expect(await world.upgrading.list()).toEqual(await world.store.list());
    expect(await world.upgrading.get(world.id)).toEqual(await world.store.get(world.id));
  });

  it('write nothing: the index keeps its mode, no format.json is made, no step runs', async () => {
    const world = await openIndexWorld({ root: temp.path() });
    const before = await snapshotOf(world.folder);
    const text = await indexTextOf(world.folder);

    await world.upgrading.list();
    await world.upgrading.get(world.id);

    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(await indexTextOf(world.folder)).toBe(text);
    expect(Object.keys(before)).not.toContain('format.json');
    expect(world.events).toEqual([]);
    expect(world.progress).toEqual([]);
  });

  it('give the same record after the conversation is opened and its index rewritten', async () => {
    const world = await openIndexWorld({ root: temp.path() });
    const listed = await world.upgrading.list();

    await world.upgrading.channels(world.id);

    expect(await world.upgrading.list()).toEqual(listed);
    expect(await indexTextOf(world.folder)).not.toContain('"mode"');
  });
});
