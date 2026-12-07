import type { ToolOutcomeArtifact } from '@sheavly/protocol/tool-outcome/tool-outcome.types';

/**
 * How a command that did not succeed ended, in words (`exit 9`, `timed out`), or `undefined` when
 * it succeeded (exit 0) or the result carries no outcome. A step with no outcome (stored before
 * it existed, or not a foreground command) says nothing about how it ended.
 */
export function failedStatus(outcome: ToolOutcomeArtifact | undefined): string | undefined {
  if (outcome === undefined) return undefined;
  if (outcome.status === 'timed_out') return 'timed out';
  if (outcome.status === 'no_exit_code') return 'no exit code';

  return outcome.exitCode === 0 ? undefined : `exit ${outcome.exitCode}`;
}

/** Whether `line` is the status line `formatResult` (coding) writes for a command that ended as `outcome` says. */
function isStatusLineOf(params: { line: string; outcome: ToolOutcomeArtifact }): boolean {
  const { line, outcome } = params;

  if (outcome.status === 'timed_out') return line === '[timed out]';
  if (outcome.status === 'exited') return line === `[exit code ${outcome.exitCode}]`;

  // Ended without a code the outcome could carry: the text says `unknown`, or a number it refused.
  return /^\[exit code (?:unknown|-?\d+)\]$/.test(line);
}

/**
 * A command's result without the two lines the harness writes first, `$ <command>` and its status
 * line (`[exit code 3]`), which the step's title and its status already say. Only when `outcome`
 * is there (the text alone is never trusted), the result starts with exactly those two lines for
 * `command` (the call's own text, which may span lines) and the status line is the one the
 * outcome's ending is written as: a command that prints such lines itself is never shortened,
 * since they come after the real ones.
 */
export function withoutCommandHeader(params: {
  content: string;
  command: string | undefined;
  outcome: ToolOutcomeArtifact | undefined;
}): string {
  const { content, command, outcome } = params;

  if (outcome === undefined || command === undefined) return content;

  const echo = `$ ${command}\n`;

  if (!content.startsWith(echo)) return content;

  const rest = content.slice(echo.length);
  const [status = ''] = rest.split('\n', 1);

  if (!isStatusLineOf({ line: status, outcome })) return content;

  return rest.slice(status.length + 1);
}
