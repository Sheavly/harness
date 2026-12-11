import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { fixturesFolder } from '../../testing/format-fixture.fake.js';
import { indexTextOf, oldIndexTextWith, openIndexWorld } from '../../testing/index-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { storedConversationIndexSchema } from '../../legacy-effort/legacy-effort.validator.js';
import { FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('index-effort-');
const keyed = z.record(z.string(), z.unknown());

/** Written by hand from what an older index meant, not by the step: each `mode` is the same `effort`. */
const EXPECTED_EFFORT = [
  ['low', 'low'],
  ['medium', 'medium'],
  ['high', 'high'],
  ['extreme', 'extreme'],
] as const;

describe('the index effort step on the fixture v3/old-index', () => {
  it('moves the conversation to the version this program reads, and rewrites the index to the golden output', async () => {
    const world = await openIndexWorld({ root: temp.path() });

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 2,
      to: FORMAT_VERSION,
      steps: 3,
      current: true,
    });
    expect(FORMAT_VERSION).toBe(5);
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);
    expect(await indexTextOf(world.folder)).toBe(
      await readFile(path.join(fixturesFolder(), 'golden', 'index-effort.json'), 'utf8'),
    );
  });

  it('keeps every other field, updatedAt and title above all, and the order of the keys', async () => {
    const world = await openIndexWorld({ root: temp.path() });
    const before = keyed.parse(JSON.parse(await indexTextOf(world.folder)));

    await world.runner.makeCurrent(world.id);

    const after = keyed.parse(JSON.parse(await indexTextOf(world.folder)));
    const { mode, ...unchanged } = before;
    const { effort, ...rest } = after;

    expect(effort).toBe(mode);
    expect(rest).toEqual(unchanged);
    expect(after.updatedAt).toBe(2300);
    expect(after.title).toBe('Old index chat');
    expect(Object.keys(after)).toEqual(
      Object.keys(before).map((k) => (k === 'mode' ? 'effort' : k)),
    );
  });

  it('is written by a second run not at all', async () => {
    const world = await openIndexWorld({ root: temp.path() });

    await world.runner.makeCurrent(world.id);

    const settled = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ steps: 0 });
    expect(await snapshotOf(world.folder)).toEqual(settled);
  });

  it('is run by the decorated store at the first access, which tells the three steps it ran', async () => {
    const world = await openIndexWorld({ root: temp.path() });

    await world.upgrading.channels(world.id);

    expect(world.events.filter(({ kind }) => kind === 'upgraded')).toMatchObject([
      { from: 2, to: 5, steps: 3 },
    ]);
    expect(await indexTextOf(world.folder)).toContain('"effort": "high"');
  });
});

describe.each(EXPECTED_EFFORT)('an index whose mode is %s', (mode, effort) => {
  it(`is rewritten with effort ${effort}, as the tolerant reader reads it and the keeper writes it at the next save`, async () => {
    const world = await openIndexWorld({ root: path.join(temp.path(), 'chain') });
    const text = await oldIndexTextWith({ folder: world.folder, mode });
    const old = await openIndexWorld({ root: path.join(temp.path(), 'old'), index: text });
    const chain = await openIndexWorld({ root: path.join(temp.path(), 'new'), index: text });

    // The old path, the reference: the tolerant reader's record written by the raw store.
    const read = storedConversationIndexSchema.parse(JSON.parse(text));

    await old.store.writeIndex(read);
    await chain.runner.makeCurrent(chain.id);

    expect(read.effort).toBe(effort);
    expect(keyed.parse(JSON.parse(await indexTextOf(chain.folder)))).toHaveProperty(
      'effort',
      effort,
    );
    expect(await indexTextOf(chain.folder)).toBe(await indexTextOf(old.folder));
    expect(await chain.store.get(chain.id)).toEqual(read);
  });
});
