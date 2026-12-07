import { parseCommand } from '@sheavly/coding/run-command/allow-list.utils';
import { approvalLiteral } from './approval-literal.utils.js';
import { SPLITTING_CHARACTERS } from './tui.constants.js';

/**
 * Whether `command` has nothing that affects how it is split into words: single ASCII spaces
 * between words, no quote, backslash, expansion, grouping, operator, glob, `~`, `#`, and no word
 * starting with `=`. Only then is the line the words themselves, and `runs as:` would say nothing.
 */
function splitsPlainly(command: string): boolean {
  return command
    .split(' ')
    .every(
      (word) =>
        word !== '' &&
        !/\s/.test(word) &&
        !SPLITTING_CHARACTERS.test(word) &&
        !word.startsWith('='),
    );
}

/** Whether `argument` is the parsed argv of one of the command's steps, not another kind of concern. */
function isCommandArgument(params: { command: string; argument: string }): boolean {
  const parsed = parseCommand(params.command);

  // A line that does not parse cannot be told: it is taken as a command, which shows more.
  return !parsed.ok || parsed.steps.some(({ argv }) => argv.join(' ') === params.argument);
}

/**
 * The rows that say why a request is asked about, as `[indent, text]` pairs, text escaped. A
 * concern about a command (its parsed argv is `argument`) is its reason alone when the line is
 * plain and says the same, else `runs as:` that argv, so the word split is always shown where it
 * could differ from the line; any other concern (the folder it runs in) is `argument: reason`.
 */
export function concernRows(params: {
  command: string;
  argument: string;
  reason: string;
}): { indent: number; text: string }[] {
  const { command, argument, reason } = params;
  const why = approvalLiteral(reason);

  if (!isCommandArgument({ command, argument })) {
    return [{ indent: 2, text: `${approvalLiteral(argument)}: ${why}` }];
  }

  if (command === argument && splitsPlainly(command)) return [{ indent: 2, text: why }];

  return [
    { indent: 2, text: `runs as: ${approvalLiteral(argument)}` },
    { indent: 4, text: why },
  ];
}
