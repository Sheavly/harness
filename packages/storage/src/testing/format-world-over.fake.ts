import path from 'node:path';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';
import { FORMAT_FILE } from '../conversation-format/format-version.constants.js';
import { FORMAT_STEPS } from '../conversation-format/format-steps.helper.js';
import { FormatRunner } from '../conversation-format/format-runner.service.js';
import type {
  FormatEvent,
  FormatHook,
  FormatProgress,
} from '../conversation-format/format-upgrade.types.js';
import { UpgradingConversationStore } from '../conversation-format/upgrading-store.service.js';
import { callCountedSteps } from './step-calls.fake.js';
import type { PlacedStreamOnly } from './stream-only.types.js';

/**
 * Test-only: a raw store on the placed conversation's workspace, a runner over `steps` (the shipped
 * chain when not given) and the decorated store over both. Each call is a process: a store and a
 * runner that have loaded nothing, over one folder. `store`, when given, is the raw store of a
 * test that needs its own (it must serve `placed.workspace`).
 */
export function formatWorldOver(params: {
  placed: PlacedStreamOnly;
  steps?: readonly FormatStep[];
  hook?: FormatHook;
  store?: FileConversationStore;
}) {
  const { placed, hook } = params;
  const store =
    params.store ??
    new FileConversationStore({
      folder: placed.workspace,
      onProblem: () => undefined,
    });
  const progress: FormatProgress[] = [];
  const { steps, calls } = callCountedSteps(params.steps ?? FORMAT_STEPS);
  const runner = new FormatRunner({
    store,
    conversations: placed.conversations,
    steps,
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
    /** How many questions and runs the runner has asked of the steps: none when it read nothing. */
    stepCalls: () => calls.count,
    formatFile: path.join(placed.folder, FORMAT_FILE),
  };
}
