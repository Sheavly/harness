import type { FormatStep, FormatVersion } from '@sheavly/core/store/format.types';
import { HistoryNoticeShapesStep } from '@sheavly/runtime/format-steps/history-notice-shapes/history-notice-shapes-step.service';
import { IndexEffortStep } from '@sheavly/runtime/format-steps/index-effort/index-effort-step.service';
import { ItemModelForAgentChannelsStep } from '@sheavly/runtime/format-steps/item-model-for-agent-channels/item-model-for-agent-channels-step.service';
import { StreamToChannelsStep } from '@sheavly/runtime/format-steps/stream-to-channels/stream-to-channels-step.service';
import { TreeForChannelsStep } from '@sheavly/runtime/format-steps/tree-for-channels/tree-for-channels-step.service';
import { formatVersionOf } from './format-chain.utils.js';

/**
 * The steps that take a conversation from the form it had before versions (0) to the form this
 * code reads, in order: step `n` goes from `n` to `n + 1`. The one list; a change of how a
 * conversation is stored is a step added at its end, never an edit to the code that reads. Step 0
 * to 1 gives a conversation stored as a stream its channels and tree; step 1 to 2 gives a
 * conversation that has channels and a stream and no tree its tree; step 2 to 3 moves the agent
 * channels of a conversation that has a tree to the item form. Version 2 reads "has a tree channel,
 * or has no stream to make one from"; version 3 reads "every agent channel is in the item form,
 * but for the ones the record of unreadable channels names and the ones held back with them".
 * Step 3 to 4 rewrites an index that holds `mode` to the form that holds `effort`; version 4 reads
 * "the index, when there is a readable one, is in today's shape". Step 4 to 5 rewrites a history
 * (`history.jsonl`, `agents/<session>.history.jsonl`) that holds a notice in an older shape, the one
 * rewrite in place of a large file in the chain, which keeps the old bytes beside it; version 5
 * reads "no history has a notice in an older shape, but for one that is damaged, which was left
 * as it is".
 */
export const FORMAT_STEPS: readonly FormatStep[] = [
  new StreamToChannelsStep(),
  new TreeForChannelsStep(),
  new ItemModelForAgentChannelsStep(),
  new IndexEffortStep(),
  new HistoryNoticeShapesStep(),
];

/** The version this code reads, derived from the last step so it can never disagree with them. */
export const FORMAT_VERSION: FormatVersion = formatVersionOf(FORMAT_STEPS);
