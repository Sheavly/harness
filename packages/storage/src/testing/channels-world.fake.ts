import path from 'node:path';
import { expect } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import type { FormatHook } from '../conversation-format/format-upgrade.types.js';
import { readFormatVersion } from '../conversation-format/format-version.helper.js';
import { listFixtures, placeFixture } from './format-fixture.fake.js';
import { formatWorldOver } from './format-world-over.fake.js';
import { streamOnlyPlace } from './stream-only.fake.js';

/** Test-only: the committed fixture of a conversation with channels, a stream and no tree. */
function channelsNoTreeFixture() {
  const found = listFixtures().find(
    ({ version, name }) => version === 1 && name === 'channels-no-tree',
  );

  if (!found) throw new Error('the fixture v1/channels-no-tree is not there');

  return found;
}

/** Test-only: the world's conversation is given its tree at the next access, and stamped version 2. */
export async function expectTreeGiven(
  world: Pick<Awaited<ReturnType<typeof openChannelsWorld>>, 'id' | 'folder' | 'upgrading'>,
): Promise<void> {
  expect(await world.upgrading.channels(world.id)).toContain('tree');
  expect(await readFormatVersion({ folder: world.folder })).toBe(2);
}

/**
 * Test-only: a world (`formatWorldOver`) on `root`/workspace over a copy of the fixture
 * `v1/channels-no-tree`, put there when `seed` (the default) and left out for a process that
 * restarts over what a crash left.
 */
export async function openChannelsWorld(params: {
  root: string;
  steps?: readonly FormatStep[];
  hook?: FormatHook;
  seed?: boolean;
}) {
  const { root, steps, hook, seed = true } = params;
  const workspace = path.join(root, 'workspace');

  if (seed) await placeFixture({ fixture: channelsNoTreeFixture(), root: workspace });

  return formatWorldOver({
    placed: streamOnlyPlace({ workspace }),
    ...(steps && { steps }),
    ...(hook && { hook }),
  });
}
