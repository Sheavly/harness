import { UsageError } from '../errors/cli.errors.js';
import { MESSAGE_TEXT_MAX } from './conversations.constants.js';
import type { ActionParams } from './conversations.types.js';
import { escapeLine } from './escape-line.utils.js';
import { selectServer } from './select-server.helper.js';
import { shortId } from './short-id.utils.js';
import { clientFor, findStored, withServerWords } from './stored.helper.js';

/**
 * `rename <id> <title...>`: gives a conversation a title of its own, the words after the id joined
 * with single spaces. A running one is renamed through its live route and a stored one through the
 * stored route, which leaves its last activity alone. The server decides what a title may be: a
 * refusal is printed in its words, and a title is never echoed from an error. One that started
 * running since the listing is refused by the stored route (`conversation_live`), and running the
 * command again renames it live.
 */
export async function renameConversation(params: ActionParams): Promise<void> {
  const { args, env, deps } = params;
  const [input, ...words] = args;

  if (input === undefined || words.length === 0) {
    throw new UsageError(
      '"sheavly conversations rename" takes an id and a title. Run "sheavly conversations --help" for how rename is used.',
    );
  }

  const { server } = await selectServer({ env, findServer: deps.findServer });
  const conversation = await findStored({ server, input });
  const title = words.join(' ');

  const route = conversation.status === 'open' ? 'renameConversation' : 'renameStoredConversation';

  await withServerWords({
    run: () => clientFor(server).send(route, { id: conversation.id, body: { title } }),
    hints: { conversation_live: 'it is running now: run the same command again to rename it' },
  });

  deps.streams.out(
    `renamed ${shortId(conversation.id)} to "${escapeLine({ text: title, max: MESSAGE_TEXT_MAX })}"\n`,
  );
}
