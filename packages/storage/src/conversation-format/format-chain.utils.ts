import type { FormatStep, FormatVersion } from '@sheavly/core/store/format.types';
import { FORMAT_STEPS, STEP_NAME } from './format-chain.constants.js';

/** The version `steps` lead to: their last target, 0 for none. */
export function formatVersionOf(steps: readonly FormatStep[]): FormatVersion {
  return steps.at(-1)?.to ?? 0;
}

/** The version this code reads, derived from the last step so it can never disagree with them. */
export const FORMAT_VERSION: FormatVersion = formatVersionOf(FORMAT_STEPS);

/**
 * What is wrong with `steps` as a chain, as sentences that name the step by its place: the first
 * step must start at 0, each must go from `n` to `n + 1`, and follow the one before without a gap
 * or a repeat, and names are plain and unique. An empty list is a valid chain (version 0). Pure.
 */
export function chainProblems(steps: readonly FormatStep[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();

  steps.forEach((step, index) => {
    const place = `step ${String(index)}`;

    if (step.from !== index) {
      problems.push(`${place} starts at ${String(step.from)}, not at ${String(index)}`);
    }

    if (step.to !== step.from + 1) {
      problems.push(`${place} goes from ${String(step.from)} to ${String(step.to)}, not by one`);
    }

    if (!STEP_NAME.test(step.name)) {
      problems.push(`${place} has a name that is not a plain identifier`);
    }

    if (seen.has(step.name)) problems.push(`${place} repeats the name of an earlier step`);

    seen.add(step.name);
  });

  return problems;
}
