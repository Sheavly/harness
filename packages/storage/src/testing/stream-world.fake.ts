import path from 'node:path';
import type { FormatStep } from '@sheavly/core/store/format.types';
import type { FormatHook } from '../conversation-format/format-upgrade.types.js';
import { formatWorldOver } from './format-world-over.fake.js';
import { placeStreamOnly, streamOnlyPlace } from './stream-only.fake.js';
import type { PlacedStreamOnly } from './stream-only.types.js';

/**
 * Test-only: a world (`formatWorldOver`) on `root`/workspace over a conversation stored as a stream
 * (`placeStreamOnly`, put there when `seed`, which is the default and is left out for a process
 * that restarts over what a crash left).
 */
export async function openStreamWorld(params: {
  root: string;
  steps?: readonly FormatStep[];
  hook?: FormatHook;
  seed?: boolean;
  oldestHistory?: boolean;
  ids?: boolean;
}) {
  const { root, steps, hook, seed = true, oldestHistory, ids } = params;
  const workspace = path.join(root, 'workspace');
  const placed: PlacedStreamOnly = seed
    ? await placeStreamOnly({
        workspace,
        ...(oldestHistory !== undefined && { oldestHistory }),
        ...(ids !== undefined && { ids }),
      })
    : streamOnlyPlace({ workspace });

  return formatWorldOver({ placed, ...(steps && { steps }), ...(hook && { hook }) });
}
