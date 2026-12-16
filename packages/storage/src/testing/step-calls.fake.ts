import type { ConversationFiles, FormatStep } from '@sheavly/core/store/format.types';

/**
 * Test-only: `step` as it is, with every call the runner makes on it counted in `calls`
 * (`applies`, `satisfied`, `run` and `verify`): a step that is not asked at all has read nothing,
 * so a test can say how often an upgrade looked at a conversation's files.
 */
function countedStep(params: { step: FormatStep; calls: { count: number } }): FormatStep {
  const { step, calls } = params;
  const applies = step.applies?.bind(step);
  const satisfied = step.satisfied?.bind(step);

  return {
    name: step.name,
    from: step.from,
    to: step.to,
    ...(step.optional && { optional: true as const }),
    ...(step.rewritesWritableFiles && { rewritesWritableFiles: true as const }),
    ...(applies && {
      applies: async (files: ConversationFiles) => {
        calls.count += 1;

        return applies(files);
      },
    }),
    ...(satisfied && {
      satisfied: async (files: ConversationFiles) => {
        calls.count += 1;

        return satisfied(files);
      },
    }),
    run: async (params: Parameters<FormatStep['run']>[0]) => {
      calls.count += 1;
      await step.run(params);
    },
    verify: async (files) => {
      calls.count += 1;

      return step.verify(files);
    },
  };
}

/** Test-only: `steps` with their calls counted in the `calls` that comes with them. */
export function callCountedSteps(steps: readonly FormatStep[]): {
  steps: readonly FormatStep[];
  calls: { count: number };
} {
  const calls = { count: 0 };

  return { steps: steps.map((step) => countedStep({ step, calls })), calls };
}
