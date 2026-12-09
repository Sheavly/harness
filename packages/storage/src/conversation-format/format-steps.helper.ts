import type { FormatStep, FormatVersion } from '@sheavly/core/store/format.types';
import { StreamToChannelsStep } from '@sheavly/runtime/format-steps/stream-to-channels/stream-to-channels-step.service';
import { TreeForChannelsStep } from '@sheavly/runtime/format-steps/tree-for-channels/tree-for-channels-step.service';
import { formatVersionOf } from './format-chain.utils.js';

/**
 * The steps that take a conversation from the form it had before versions (0) to the form this
 * code reads, in order: step `n` goes from `n` to `n + 1`. The one list; a change of how a
 * conversation is stored is a step added at its end, never an edit to the code that reads. Step 0
 * to 1 gives a conversation stored as a stream its channels and tree; step 1 to 2 gives a
 * conversation that has channels and a stream and no tree its tree. Version 2 reads "has a tree
 * channel, or has no stream to make one from".
 */
export const FORMAT_STEPS: readonly FormatStep[] = [
  new StreamToChannelsStep(),
  new TreeForChannelsStep(),
];

/** The version this code reads, derived from the last step so it can never disagree with them. */
export const FORMAT_VERSION: FormatVersion = formatVersionOf(FORMAT_STEPS);
