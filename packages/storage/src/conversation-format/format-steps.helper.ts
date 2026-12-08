import type { FormatStep, FormatVersion } from '@sheavly/core/store/format.types';
import { StreamToChannelsStep } from '@sheavly/runtime/format-steps/stream-to-channels/stream-to-channels-step.service';
import { formatVersionOf } from './format-chain.utils.js';

/**
 * The steps that take a conversation from the form it had before versions (0) to the form this
 * code reads, in order: step `n` goes from `n` to `n + 1`. The one list; a change of how a
 * conversation is stored is a step added at its end, never an edit to the code that reads. Step 0
 * to 1 gives a conversation stored as a stream its channels and tree.
 */
export const FORMAT_STEPS: readonly FormatStep[] = [new StreamToChannelsStep()];

/** The version this code reads, derived from the last step so it can never disagree with them. */
export const FORMAT_VERSION: FormatVersion = formatVersionOf(FORMAT_STEPS);
