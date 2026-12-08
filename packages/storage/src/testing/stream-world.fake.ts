import path from 'node:path';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { FORMAT_FILE } from '../conversation-format/format-version.constants.js';
import { FormatRunner } from '../conversation-format/format-runner.service.js';
import type {
  FormatEvent,
  FormatHook,
  FormatProgress,
} from '../conversation-format/format-upgrade.types.js';
import { UpgradingConversationStore } from '../conversation-format/upgrading-store.service.js';
import { placeStreamOnly, streamOnlyPlace } from './stream-only.fake.js';
import { StreamReadCountingStore } from './stream-reads.fake.js';
import type { PlacedStreamOnly } from './stream-only.types.js';

/**
 * Test-only: a raw store on `root` over a conversation stored as a stream (`placeStreamOnly`, put
 * there when `seed`, which is the default and is left out for a process that restarts over what a
 * crash left), a runner over `steps` (the shipped chain when not given) and the decorated store over
 * both. Each call is a process: a store and a runner that have loaded nothing, over one folder.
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
  const store = new StreamReadCountingStore({ folder: workspace, onProblem: () => undefined });
  const progress: FormatProgress[] = [];
  const runner = new FormatRunner({
    store,
    conversations: placed.conversations,
    ...(steps && { steps }),
    ...(hook && { hook }),
    onProgress: (each) => progress.push(each),
  });
  const events: FormatEvent[] = [];
  const upgrading = new UpgradingConversationStore({
    store,
    runner,
    onFormat: (event) => events.push(event),
  });

  return {
    ...placed,
    store,
    runner,
    /** The decorated store over `store` and `runner`, and what it told its `onFormat`. */
    upgrading,
    events,
    progress,
    formatFile: path.join(placed.folder, FORMAT_FILE),
  };
}
