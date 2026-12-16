import type { ConversationFiles, FormatStep } from '@sheavly/core/store/format.types';
import { STEPS_READING_OWN_FILES } from './format-census.constants.js';
import { CensusWriteRefusedError } from './format-census.errors.js';
import type { ChainVerdict } from './format-census.types.js';

/** What one step's checks say of the files as they are, as the runner asks them (`applies`, then `satisfied`). */
type Answer = 'runs' | 'satisfied' | 'blocked' | 'threw';

/**
 * Asks step `step` the runner's two questions of `files`: a step with no `applies` always runs;
 * `applies` true means the chain will run it; false and `satisfied` true means its work is already
 * there and the version moves on; false and not satisfied means its input is missing and the chain
 * stops (the conversation is refused, unless the step is optional). A check that throws is its own answer, as the runner takes it for a failed step. Only a
 * write attempt is not an answer: it ends the census.
 */
async function answerOf(params: { step: FormatStep; files: ConversationFiles }): Promise<Answer> {
  const { step, files } = params;

  try {
    // Asked as members of the step, which may use `this`.
    if (!step.applies) return 'runs';

    if (await step.applies(files)) return 'runs';

    return step.satisfied && (await step.satisfied(files)) ? 'satisfied' : 'blocked';
  } catch (caughtError) {
    if (caughtError instanceof CensusWriteRefusedError) throw caughtError;

    return 'threw';
  }
}

/**
 * What the real steps' checks say of a conversation at `from`, asked in order of the files as they are
 * (read only: `files` throws on a write). A step that is to run changes what the steps after it
 * read, so a later step is asked only when it reads files no earlier step writes (`readingOwnFiles`,
 * the index and history steps); any other is left `unjudged`, never counted as having its input.
 * The first step that is blocked, or whose check threw, ends the walk as it ends the runner's
 * (an optional step's failed check leaves the conversation at that version, opened as it is).
 */
export async function judgeChain(params: {
  steps: readonly FormatStep[];
  from: number;
  files: ConversationFiles;
  readingOwnFiles?: readonly string[];
}): Promise<ChainVerdict> {
  const { steps, from, files, readingOwnFiles = STEPS_READING_OWN_FILES } = params;
  let willRun = false;
  let unjudged = false;

  for (const step of steps.slice(from)) {
    if (willRun && !readingOwnFiles.includes(step.name)) {
      unjudged = true;
      continue;
    }

    const answer = await answerOf({ step, files });

    if (answer === 'runs') willRun = true;

    if (answer === 'blocked' && !step.optional) {
      return { state: 'stuck', step: step.from, unjudged };
    }

    // An optional step with no input leaves the conversation open at its version, as a failed one does.
    if (answer === 'blocked' || answer === 'threw') {
      return {
        state: step.optional ? 'optional_skipped' : 'check_failed',
        step: step.from,
        unjudged,
      };
    }
  }

  return { state: 'clear', unjudged };
}
