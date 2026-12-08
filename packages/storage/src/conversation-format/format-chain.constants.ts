import type { FormatStep } from '@sheavly/core/store/format.types';
import type { DetectionRule } from './format-upgrade.types.js';

/**
 * The steps that take a conversation from the form it had before versions (0) to the form this
 * code reads, in order: step `n` goes from `n` to `n + 1`. The one list; a change of how a
 * conversation is stored is a step added at its end, never an edit to the code that reads.
 */
export const FORMAT_STEPS: readonly FormatStep[] = [];

/**
 * The rules that place a conversation with no version file, oldest form first: a conversation that
 * a rule matches is in that rule's form. There are none while there are no steps: everything stored
 * so far is version 0, today's form in all its tolerated shapes. A later step adds the rule for the
 * form before it, from what a conversation's folder holds (the names in `FormatEvidence`: which of
 * `history.json`, `stream.jsonl`, `channels/tree.jsonl` it has), and the first line of a channel
 * when the names are not enough.
 */
export const DETECTION_RULES: readonly DetectionRule[] = [];

/** How many conversations' refusals the store remembers having told; the oldest goes first. */
export const MAX_REMEMBERED_REFUSALS = 1000;

/** What a step's name is made of: lowercase words joined by dashes, so it reads in a report and a log. */
export const STEP_NAME = /^[a-z][a-z0-9-]*$/;
