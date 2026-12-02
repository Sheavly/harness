import { UsageError } from '../errors/cli.errors.js';
import { MESSAGE_TEXT_MAX } from './conversations.constants.js';
import type { ConversationAction } from './conversations.types.js';
import { escapeLine } from './escape-line.utils.js';

/** The ending every usage message of the group has. */
function pointToHelp(action: ConversationAction): string {
  return `Run "sheavly conversations --help" for how ${action} is used.`;
}

/**
 * Splits a subcommand's arguments into the flags it takes (`flags`, each given at most once in any
 * place) and the words that are left, in order. An argument that starts with `-` and is not one of
 * the flags is a `UsageError`, written escaped. Not for `rename`, whose title may start with `-`.
 */
export function splitArgs(params: {
  action: ConversationAction;
  args: readonly string[];
  flags: readonly string[];
}): { given: ReadonlySet<string>; words: string[] } {
  const { action, args, flags } = params;
  const given = new Set<string>();
  const words: string[] = [];

  for (const arg of args) {
    if (flags.includes(arg)) {
      given.add(arg);
    } else if (arg.startsWith('-')) {
      const shown = escapeLine({ text: arg, max: MESSAGE_TEXT_MAX });

      throw new UsageError(
        `"sheavly conversations ${action}" has no option "${shown}". ${pointToHelp(action)}`,
      );
    } else {
      words.push(arg);
    }
  }

  return { given, words };
}

/** Fails with a `UsageError` unless exactly `count` words were given; `what` says what they are. */
export function requireWords(params: {
  action: ConversationAction;
  words: readonly string[];
  count: number;
  what: string;
}): void {
  const { action, words, count, what } = params;

  if (words.length === count) return;

  throw new UsageError(
    `"sheavly conversations ${action}" takes ${what}, got ${String(words.length)} argument(s). ${pointToHelp(action)}`,
  );
}
