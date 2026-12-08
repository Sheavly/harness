import { z } from 'zod';
import { outputRefSchema } from '../output/output.validator.js';
import { MAX_EXIT_CODE, TOOL_OUTCOME_KIND } from './tool-outcome.constants.js';

const outcomeShape = {
  kind: z.literal(TOOL_OUTCOME_KIND),
  /** The complete output's reference, when the harness stored it. */
  outputRef: outputRefSchema.exactOptional(),
};

/**
 * How a command ended, produced by the harness and never read from the command's output. Each
 * state is its own member so none can carry a field of another: `exited` has the process's exit
 * code, `timed_out` is a command the deadline stopped, and `no_exit_code` is one that ended
 * without a code (a signal killed it). A UI finds it among a result's artifacts with
 * `readToolOutcome`. Strict: a field this schema does not know makes the artifact invalid.
 */
export const toolOutcomeArtifactSchema = z.discriminatedUnion('status', [
  z.strictObject({
    ...outcomeShape,
    status: z.literal('exited'),
    exitCode: z.number().int().min(0).max(MAX_EXIT_CODE),
  }),
  z.strictObject({ ...outcomeShape, status: z.literal('timed_out') }),
  z.strictObject({ ...outcomeShape, status: z.literal('no_exit_code') }),
]);
