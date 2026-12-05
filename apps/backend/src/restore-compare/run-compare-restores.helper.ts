import { ConversationsError } from '@sheavly/host/errors/conversations.errors';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { compareStoredRestores } from './compare-stored-restores.helper.js';
import { COMPARE_USAGE } from './restore-compare.constants.js';
import type { CompareOutcome } from './restore-compare.types.js';
import { reportLines } from './restore-compare.utils.js';

/**
 * One line that says why a comparison could not be made, and nothing a conversation or a path
 * holds: a refusal (`bad_request`) is a fixed text of this tool's, any other error is told by its
 * reason or its name, never its message, which may quote a path or a stored text, nor its stack.
 */
function failureLine(caughtError: unknown): string {
  if (caughtError instanceof ConversationsError) {
    return caughtError.reason === 'bad_request'
      ? caughtError.message
      : `The comparison failed: ${caughtError.reason}`;
  }

  return caughtError instanceof Error
    ? `The comparison failed: ${caughtError.name}`
    : 'The comparison failed';
}

/**
 * Runs the comparison for the command line `args` (a copy of a workspace folder, a conversation id)
 * and says what to print and how to exit: 0 when the two restores are equal, 1 only when they differ,
 * and 2 for a wrong call, a refusal or any error, which print one line on stderr and no stack. It
 * does not exit or print itself, so what it answers can be tested.
 */
export async function runCompareRestores(params: {
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}): Promise<CompareOutcome> {
  const [workspace, id] = params.args;

  if (workspace === undefined || id === undefined) {
    return { exitCode: 2, stdout: '', stderr: `${COMPARE_USAGE}\n` };
  }

  const parsed = conversationIdSchema.safeParse(id);

  if (!parsed.success) {
    return { exitCode: 2, stdout: '', stderr: 'The conversation id is not valid\n' };
  }

  try {
    const report = await compareStoredRestores({ workspace, id: parsed.data, env: params.env });

    return {
      exitCode: report.result === 'equal' ? 0 : 1,
      stdout: `${reportLines(report).join('\n')}\n`,
      stderr: '',
    };
  } catch (caughtError) {
    // Whatever went wrong is told as one sanitised line: this tool's output is pasted into reports.
    return { exitCode: 2, stdout: '', stderr: `${failureLine(caughtError)}\n` };
  }
}
