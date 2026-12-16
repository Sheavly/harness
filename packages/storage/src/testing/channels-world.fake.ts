import path from 'node:path';
import { expect } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { FORMAT_VERSION } from '../conversation-format/format-steps.helper.js';
import type { FormatHook } from '../conversation-format/format-upgrade.types.js';
import { readFormatVersion } from '../conversation-format/format-version.helper.js';
import { listFixtures, placeFixture } from './format-fixture.fake.js';
import { formatWorldOver } from './format-world-over.fake.js';
import { streamOnlyPlace } from './stream-only.fake.js';
import type { FileConversationStore } from '../conversation-store/conversation-store.service.js';

/** Test-only: the committed fixture `v<version>/<name>`; a test that names none has a mistake. */
function fixtureNamed(params: { version: number; name: string }) {
  const found = listFixtures().find(
    ({ version, name }) => version === params.version && name === params.name,
  );

  if (!found) throw new Error(`the fixture v${String(params.version)}/${params.name} is not there`);

  return found;
}

/**
 * Test-only: the world's conversation is given its tree at the next access, and stamped with
 * `version`: the one the chain ends at by default, and the one before its last step for a
 * conversation that was let through in this process (that step rewrites a log a writer may hold,
 * so it waits for the next process).
 */
export async function expectTreeGiven(params: {
  world: Pick<Awaited<ReturnType<typeof openChannelsWorld>>, 'id' | 'folder' | 'upgrading'>;
  version?: number;
}): Promise<void> {
  const { world, version = FORMAT_VERSION } = params;

  expect(await world.upgrading.channels(world.id)).toContain('tree');
  expect(await readFormatVersion({ folder: world.folder })).toBe(version);
}

/**
 * Test-only: a world (`formatWorldOver`) on `root`/workspace over a copy of `fixture`
 * (`v<version>/<name>`), put there when `seed` (the default) and left out for a process that
 * restarts over what a crash left.
 */
export async function openFixtureWorld(params: {
  root: string;
  fixture: { version: number; name: string };
  steps?: readonly FormatStep[];
  hook?: FormatHook;
  seed?: boolean;
  /** The raw store, when the test needs its own; it must serve `<root>/workspace`. */
  store?: FileConversationStore;
}) {
  const { root, fixture, steps, hook, store, seed = true } = params;
  const workspace = path.join(root, 'workspace');

  if (seed) await placeFixture({ fixture: fixtureNamed(fixture), root: workspace });

  return formatWorldOver({
    placed: streamOnlyPlace({ workspace }),
    ...(steps && { steps }),
    ...(hook && { hook }),
    ...(store && { store }),
  });
}

/** Test-only: a world over a copy of the fixture `v1/channels-no-tree`: channels, a stream and no tree. */
export async function openChannelsWorld(params: {
  root: string;
  steps?: readonly FormatStep[];
  hook?: FormatHook;
  seed?: boolean;
}) {
  return openFixtureWorld({ ...params, fixture: { version: 1, name: 'channels-no-tree' } });
}
