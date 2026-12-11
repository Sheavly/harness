import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FormatStep } from '@sheavly/core/store/format.types';
import type { FormatHook } from '../conversation-format/format-upgrade.types.js';
import { openFixtureWorld } from './channels-world.fake.js';

/** The fixture `v3/old-index`: a tree, item-form channels and an index that holds `mode`. */
const OLD_INDEX = { version: 3, name: 'old-index' };

/** Test-only: the index file of conversation folder `folder`, as text. */
export async function indexTextOf(folder: string): Promise<string> {
  return readFile(path.join(folder, 'index.json'), 'utf8');
}

/** Test-only: the fixture's old index with its `mode` set to `mode`, as the file's text. */
export async function oldIndexTextWith(params: { folder: string; mode: string }): Promise<string> {
  return (await indexTextOf(params.folder)).replace('"mode": "high"', `"mode": "${params.mode}"`);
}

/**
 * Test-only: a world (`formatWorldOver`) on `root` over a copy of the fixture `v3/old-index`: a
 * conversation with a tree and an index in the older shape, no version file. `index`, when given,
 * is put in the copy's `index.json` as the file's text (a damaged, a current or a changed one),
 * and `seed: false` is a process that restarts over what a crash left.
 */
export async function openIndexWorld(params: {
  root: string;
  index?: string;
  steps?: readonly FormatStep[];
  hook?: FormatHook;
  seed?: boolean;
}) {
  const { index, ...rest } = params;
  const world = await openFixtureWorld({ ...rest, fixture: OLD_INDEX });

  if (index !== undefined && params.seed !== false) {
    await writeFile(path.join(world.folder, 'index.json'), index);
  }

  return world;
}
