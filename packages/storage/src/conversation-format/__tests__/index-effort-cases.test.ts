import { rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { indexTextOf, oldIndexTextWith, openIndexWorld } from '../../testing/index-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('index-effort-cases-');

/** The fixture's index as an older program wrote it with mode and effort both, and one in neither shape. */
const FIXED = '"mode": "high"';

describe('a conversation whose index the step cannot move', () => {
  it('with no index is not stamped at version 4, and nothing is written', async () => {
    const world = await openIndexWorld({ root: temp.path() });

    await rm(path.join(world.folder, 'index.json'));

    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 3, current: false });
    // The earlier steps stamped version 3 (the tree is there); the last one stops with no index to read.
    expect(Object.keys(await snapshotOf(world.folder)).toSorted()).toEqual(
      [...Object.keys(before), 'format.json'].toSorted(),
    );
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });

  it.each([
    ['not JSON', 'garbage {'],
    ['an empty file', ''],
    ['a list', '[]'],
    ['an index with no model', '{"id":"00000000-0000-4000-8000-0000000000a1","mode":"high"}'],
  ])(
    'that is damaged (%s) is not refused, is not rewritten and is not stamped',
    async (_name, text) => {
      const world = await openIndexWorld({ root: temp.path(), index: text });

      expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 3, current: false });
      expect(await indexTextOf(world.folder)).toBe(text);
      expect(await readFormatVersion({ folder: world.folder })).toBe(3);
      // The store's own reader judges it as it does today: a problem to list, the conversation unlisted.
      expect(await world.store.get(world.id)).toBeUndefined();
    },
  );

  it('with an invalid mode is neither shape: left as it is, not stamped', async () => {
    const world = await openIndexWorld({ root: temp.path() });
    const text = await oldIndexTextWith({ folder: world.folder, mode: 'turbo' });

    const again = await openIndexWorld({ root: path.join(temp.path(), 'b'), index: text });

    expect(await again.runner.makeCurrent(again.id)).toMatchObject({ to: 3, current: false });
    expect(await indexTextOf(again.folder)).toBe(text);
  });
});

describe('a conversation whose index is already in the shape this program writes', () => {
  it('is stamped 4 with no run, and only format.json is written (the case of a conversation saved since)', async () => {
    const world = await openIndexWorld({ root: temp.path() });
    const text = (await indexTextOf(world.folder)).replace(FIXED, '"effort": "high"');
    const current = await openIndexWorld({ root: path.join(temp.path(), 'c'), index: text });
    const before = await snapshotOf(current.folder);

    expect(await current.runner.makeCurrent(current.id)).toMatchObject({
      from: 2,
      to: 4,
      steps: 2,
    });
    expect(await snapshotOf(current.folder)).toEqual({
      ...before,
      'format.json': (await snapshotOf(current.folder))['format.json'],
    });
    expect(await readFormatVersion({ folder: current.folder })).toBe(4);
    expect(await indexTextOf(current.folder)).toBe(text);
  });

  it("that holds both keys is today's shape (the new key has always won): stamped, left as it is", async () => {
    const world = await openIndexWorld({ root: temp.path() });
    const both = (await indexTextOf(world.folder)).replace(
      FIXED,
      '"mode": "low",\n  "effort": "high"',
    );
    const held = await openIndexWorld({ root: path.join(temp.path(), 'd'), index: both });

    expect(await held.runner.makeCurrent(held.id)).toMatchObject({ to: 4, current: true });
    expect(await indexTextOf(held.folder)).toBe(both);
    expect(await held.store.get(held.id)).toMatchObject({ effort: 'high' });
  });
});
