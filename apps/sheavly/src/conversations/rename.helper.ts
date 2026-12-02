import { UsageError } from '../errors/cli.errors.js';
import { MESSAGE_TEXT_MAX } from './conversations.constants.js';
import type { ActionParams } from './conversations.types.js';
import { escapeLine } from './escape-line.utils.js';
import { selectServer } from './select-server.helper.js';
import { shortId } from './short-id.utils.js';
import { clientFor, findStored, withServerWords } from './stored.helper.js';

/**
 * `rename <id> <title...>`: gives a running conversation a title of its own, the words after the
 * id joined with single spaces. The server decides what a title may be and what may be renamed: a
 * refusal is printed in its words, and a title is never echoed from an error. A stored
 * conversation that is not running is refused by the server, so the hint says how to start it.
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

  await withServerWords({
    run: () =>
      clientFor(server).send('renameConversation', { id: conversation.id, body: { title } }),
    hints: {
      not_found: `only a running conversation can be renamed: "sheavly conversations resume ${shortId(conversation.id)}" opens it again, and leaving its chat with /exit keeps it running`,
    },
  });

  deps.streams.out(
    `renamed ${shortId(conversation.id)} to "${escapeLine({ text: title, max: MESSAGE_TEXT_MAX })}"\n`,
  );
}
