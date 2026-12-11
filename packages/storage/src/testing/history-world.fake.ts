import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { expect } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import type { FormatHook } from '../conversation-format/format-upgrade.types.js';
import { snapshotOf } from './channel-migration.fake.js';
import { openFixtureWorld } from './channels-world.fake.js';
import { fixturesFolder } from './format-fixture.fake.js';

/** The fixture `v4/old-notices`: a history and two sub-agents' with old notices in all but one. */
const OLD_NOTICES = { version: 4, name: 'old-notices' };

/**
 * Test-only: a world (`formatWorldOver`) on `root` over a copy of the fixture `v4/old-notices`: a
 * conversation at version 4 whose histories hold notices in the old shape. `seed: false` is a
 * process that restarts over what a crash left.
 */
export async function openHistoryWorld(params: {
  root: string;
  steps?: readonly FormatStep[];
  hook?: FormatHook;
  seed?: boolean;
}) {
  return openFixtureWorld({ ...params, fixture: OLD_NOTICES });
}

type HistoryWorld = Awaited<ReturnType<typeof openHistoryWorld>>;

/** Test-only: the conversation is current, and asking again moves no file. */
export async function expectSettled(world: HistoryWorld): Promise<void> {
  const settled = await snapshotOf(world.folder);

  expect(await world.runner.makeCurrent(world.id)).toMatchObject({ steps: 0 });
  expect(await snapshotOf(world.folder)).toEqual(settled);
}

/** Test-only: the history `name` is whole, as the fixture had it (`old`) or as the step writes it (`new`). */
export async function expectHistory(params: {
  folder: string;
  name: string;
  form: 'old' | 'new';
}): Promise<void> {
  const { folder, name, form } = params;
  const expected = form === 'old' ? await fixtureText(name) : await goldenText(name);

  expect(await textIn({ folder, name })).toBe(expected);
}

/** Test-only: `expectHistory` for the conversation's main history. */
export async function expectMainHistory(params: {
  folder: string;
  form: 'old' | 'new';
}): Promise<void> {
  await expectHistory({ ...params, name: 'history.jsonl' });
}

/** Test-only: the file `name` of a conversation folder, as text. */
export async function textIn(params: { folder: string; name: string }): Promise<string> {
  return readFile(path.join(params.folder, params.name), 'utf8');
}

/** Test-only: the fixture's file `name` as the earlier form had it, as text. */
export async function fixtureText(name: string): Promise<string> {
  return readFile(path.join(fixturesFolder(), 'v4', 'old-notices', name), 'utf8');
}

/** Test-only: the committed golden output for the file `name`: what the step makes of the fixture. */
export async function goldenText(name: string): Promise<string> {
  return readFile(path.join(fixturesFolder(), 'golden', 'history-notice-shapes', name), 'utf8');
}

/** Test-only: the inode and the modification time of `file`, to tell a file that was not touched. */
export async function identityOf(file: string): Promise<string> {
  const { ino, mtimeMs, size } = await stat(file);

  return `${String(ino)}:${String(mtimeMs)}:${String(size)}`;
}
