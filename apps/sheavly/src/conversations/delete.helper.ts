import { ConversationsError } from '../errors/cli.errors.js';
import { requireWords, splitArgs } from './args.utils.js';
import { MESSAGE_TEXT_MAX, YES_FLAG } from './conversations.constants.js';
import type { ActionParams, ListedConversation } from './conversations.types.js';
import { escapeLine } from './escape-line.utils.js';
import { selectServer } from './select-server.helper.js';
import { shortId } from './short-id.utils.js';
import { clientFor, findStored, withServerWords } from './stored.helper.js';

/** A conversation as the prompt and the messages name it: `"<title>" (<short id>)`. */
function named(conversation: ListedConversation): string {
  const title = escapeLine({ text: conversation.title, max: MESSAGE_TEXT_MAX });

  return `"${title}" (${shortId(conversation.id)})`;
}

/**
 * Whether the user agrees: `--yes` says so; else a terminal is asked `[y/N]`; with neither it
 * throws, since a script never deletes by default. Nothing is changed here.
 */
async function agreed(params: {
  conversation: ListedConversation;
  yes: boolean;
  interactive: boolean;
  confirm: (question: string) => Promise<boolean>;
}): Promise<boolean> {
  const { conversation, yes, interactive, confirm } = params;

  if (yes) return true;

  if (!interactive) {
    throw new ConversationsError(
      `there is no terminal to ask in, so ${named(conversation)} was not deleted: pass --yes to delete it without asking`,
    );
  }

  return confirm(`Delete ${named(conversation)}? This cannot be undone. [y/N] `);
}

/**
 * `delete <id> [--yes]`: removes a stored conversation for good (`DELETE /stored-conversations`).
 * A running conversation is refused before anything is asked, and the server refuses one that
 * started running since (`conversation_live`) in its own words: this command never closes a
 * conversation. Without `--yes` it asks on a terminal and refuses without one; an answer that is
 * not yes ends with `not deleted` on stderr and exit 1.
 */
export async function deleteConversation(params: ActionParams): Promise<void> {
  const { args, env, deps } = params;
  const { given, words } = splitArgs({ action: 'delete', args, flags: [YES_FLAG] });

  requireWords({ action: 'delete', words, count: 1, what: 'one id' });

  const [input = ''] = words;
  const { server } = await selectServer({ env, findServer: deps.findServer });
  const conversation = await findStored({ server, input });

  if (conversation.status === 'open') {
    throw new ConversationsError(
      `${named(conversation)} is running and was not deleted: resume it ("sheavly conversations resume ${shortId(conversation.id)}") and end it with /close first`,
    );
  }

  const yes = await agreed({
    conversation,
    yes: given.has(YES_FLAG),
    interactive: deps.interactive,
    confirm: deps.confirm,
  });

  // A refusal exits 1, so `if sheavly conversations delete …` is false when the user said no.
  if (!yes) throw new ConversationsError('not deleted');

  await withServerWords({
    run: () => clientFor(server).send('deleteStoredConversation', { id: conversation.id }),
    hints: {
      conversation_live: 'it is running: resume it and end it with /close, then delete it',
      storage_failed: 'it may be partly deleted: run the command again',
    },
  });

  deps.streams.out(`deleted ${named(conversation)}\n`);
}
