import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { FORMAT_VERSION } from '../conversation-format/format-steps.helper.js';
import type { MigrationStepHook } from '../conversation-store/channel-migration.types.js';
import type { FormatHook } from '../conversation-format/format-upgrade.types.js';
import { openFixtureWorld } from './channels-world.fake.js';
import { EVENT_FORM_FIXTURE } from './item-world.constants.js';
import { MigrationHookStore } from './migration-hook-store.fake.js';
import { settledSnapshotOf } from './settled-snapshot.fake.js';

/**
 * Test-only: a world (`formatWorldOver`) on `root`/workspace over a copy of a fixture (the
 * conversation with agent channels in the earlier form unless `fixture` says another), whose raw
 * store reports each step of a channel replacement to `step`: the world of the tests of the item
 * model step, which cut a replacement short at its commit points.
 */
export async function openItemWorld(params: {
  root: string;
  fixture?: { version: number; name: string };
  step?: MigrationStepHook;
  steps?: readonly FormatStep[];
  hook?: FormatHook;
  seed?: boolean;
}) {
  const { root, step, fixture = EVENT_FORM_FIXTURE, ...rest } = params;
  const store = new MigrationHookStore({
    folder: path.join(root, 'workspace'),
    ...(step && { step }),
  });

  return openFixtureWorld({ ...rest, root, fixture, store });
}

/**
 * Test-only: a run of the chain over the world's conversation, which is at the latest version, runs
 * no step and writes nothing (but the channel readers' index caches).
 */
export async function expectSecondRunWritesNothing(
  world: Pick<Awaited<ReturnType<typeof openItemWorld>>, 'folder' | 'id' | 'runner'>,
): Promise<void> {
  const settled = await settledSnapshotOf(world.folder);

  expect(await world.runner.makeCurrent(world.id)).toMatchObject({
    from: FORMAT_VERSION,
    steps: 0,
  });
  expect(await settledSnapshotOf(world.folder)).toEqual(settled);
}

/** Test-only: the world's conversation without the channels `names`, as if it never had them. */
export async function removeChannels(params: {
  world: { folder: string };
  names: readonly string[];
}): Promise<void> {
  for (const name of params.names) {
    await rm(path.join(params.world.folder, 'channels', `${name}.jsonl`));
  }
}

/**
 * Test-only: replaces line `line` (0-based) of the log of `channel` with text that is not JSON,
 * as a damaged disk leaves a log: the channel can no longer be read past it.
 */
export async function breakLine(params: {
  world: { folder: string };
  channel: string;
  line: number;
}): Promise<void> {
  const file = path.join(params.world.folder, 'channels', `${params.channel}.jsonl`);
  const lines = (await readFile(file, 'utf8')).split('\n');

  lines[params.line] = 'this line is not JSON';
  await writeFile(file, lines.join('\n'));
}
