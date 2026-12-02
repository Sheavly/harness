import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { BackendError } from '../errors/backend.errors.js';
import { RESUME_JOINED_PREFIX } from './client.constants.js';

/**
 * What `--resume` asks for, and the arguments without it. `--resume <id>` names a conversation
 * (the id is removed, so it is not in the prompt), and so does `--resume=<id>`: a whole argument
 * that starts with `--resume=`, whose value must be an id. `--resume` alone, or followed by another
 * flag (an argument that starts with `-`, which stays an argument), asks for the latest
 * conversation of the current folder: `'latest'`. None when the flag is absent. Throws when the
 * flag is followed by a word that is not a conversation id (a lowercase UUID), or `--resume=` has
 * no id: a mistyped id never turns into a different conversation.
 */
export function resumeArgs(args: readonly string[]): {
  resume: ConversationId | 'latest' | undefined;
  args: readonly string[];
} {
  const index = args.findIndex((arg) => arg === '--resume' || arg.startsWith(RESUME_JOINED_PREFIX));

  if (index === -1) return { resume: undefined, args };

  const flag = args[index] ?? '';

  if (flag !== '--resume') {
    return {
      resume: parseId(flag.slice(RESUME_JOINED_PREFIX.length)),
      args: args.filter((_, position) => position !== index),
    };
  }

  const next = args[index + 1];

  if (next === undefined || next.startsWith('-')) {
    return { resume: 'latest', args: args.filter((_, position) => position !== index) };
  }

  return {
    resume: parseId(next),
    args: args.filter((_, position) => position !== index && position !== index + 1),
  };
}

function parseId(value: string | undefined): ConversationId {
  const parsed = conversationIdSchema.safeParse(value);

  if (!parsed.success) {
    throw new BackendError({
      message:
        '--resume requires a conversation id, or no value to resume the latest conversation of this folder',
    });
  }

  return parsed.data;
}
