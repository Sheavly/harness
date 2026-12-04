import type { CliCommand } from '../command/command.types.js';
import { UsageError } from '../errors/cli.errors.js';
import {
  CONVERSATIONS_HELP,
  CONVERSATIONS_NAME,
  CONVERSATIONS_SUMMARY,
  CONVERSATION_ACTIONS,
} from './conversations.constants.js';
import type { ActionParams, ConversationAction, ConversationsDeps } from './conversations.types.js';
import { deleteConversation } from './delete.helper.js';
import { listConversations } from './list.helper.js';
import { migrateConversations } from './migrate.helper.js';
import { renameConversation } from './rename.helper.js';
import { resumeConversation } from './resume.helper.js';

/** The action named by `word`, or `undefined` when it is none of them. */
function actionOf(word: string | undefined): ConversationAction | undefined {
  return CONVERSATION_ACTIONS.find((action) => action === word);
}

/** Runs the subcommand `action` names. */
function runAction(params: { action: ConversationAction } & ActionParams): Promise<void> {
  const { action, ...given } = params;

  switch (action) {
    case 'list':
      return listConversations(given);
    case 'rename':
      return renameConversation(given);
    case 'resume':
      return resumeConversation(given);
    case 'delete':
      return deleteConversation(given);
    case 'migrate':
      return migrateConversations(given);
  }
}

/**
 * The `conversations` command: lists, renames, resumes, deletes and migrates the conversations the
 * user's running server holds, through its API only. The subcommand is named first and a wrong one is a
 * `UsageError`; each subcommand looks the server up once its arguments are known to be well
 * formed, and a missing server ends it with the finder's own message (how to start one). Everything the
 * process provides (the lookup, the chat, a way to ask) is passed in so a test supplies its own.
 */
export function createConversationsCommand(deps: ConversationsDeps): CliCommand {
  return {
    name: CONVERSATIONS_NAME,
    summary: CONVERSATIONS_SUMMARY,
    help: CONVERSATIONS_HELP,
    run: async ({ args, env }) => {
      const [word, ...rest] = args;
      const action = actionOf(word);

      if (action === undefined) {
        throw new UsageError(
          `"sheavly conversations" takes one of ${CONVERSATION_ACTIONS.join(', ')}, got ${word === undefined ? 'nothing' : `"${word}"`}. Run "sheavly conversations --help".`,
        );
      }

      await runAction({ action, args: rest, env, deps });
    },
  };
}
